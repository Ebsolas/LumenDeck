-- Minimal JSON encode/decode for LumenDeck protocol messages.
local json = {}

local function skip(s, i)
  while true do
    local c = s:sub(i, i)
    if c == " " or c == "\t" or c == "\n" or c == "\r" then
      i = i + 1
    else
      return i
    end
  end
end

local decode

local function decode_string(s, i)
  i = i + 1
  local out = {}
  while i <= #s do
    local c = s:sub(i, i)
    if c == '"' then
      return table.concat(out), i + 1
    elseif c == "\\" then
      local n = s:sub(i + 1, i + 1)
      local map = { n = "\n", r = "\r", t = "\t", ['"'] = '"', ["\\"] = "\\", ["/"] = "/" }
      if n == "u" then
        out[#out + 1] = "?"
        i = i + 6
      else
        out[#out + 1] = map[n] or n
        i = i + 2
      end
    else
      out[#out + 1] = c
      i = i + 1
    end
  end
  error("unterminated string")
end

local function decode_number(s, i)
  local j = i
  while s:sub(j, j):match("[%d%+%-eE%.]") do
    j = j + 1
  end
  return tonumber(s:sub(i, j - 1)), j
end

local function decode_array(s, i)
  i = skip(s, i + 1)
  local arr = {}
  if s:sub(i, i) == "]" then
    return arr, i + 1
  end
  while true do
    local v
    v, i = decode(s, i)
    arr[#arr + 1] = v
    i = skip(s, i)
    local c = s:sub(i, i)
    if c == "]" then
      return arr, i + 1
    end
    if c ~= "," then
      error("expected comma in array")
    end
    i = skip(s, i + 1)
  end
end

local function decode_object(s, i)
  i = skip(s, i + 1)
  local obj = {}
  if s:sub(i, i) == "}" then
    return obj, i + 1
  end
  while true do
    i = skip(s, i)
    if s:sub(i, i) ~= '"' then
      error("expected string key")
    end
    local key
    key, i = decode_string(s, i)
    i = skip(s, i)
    if s:sub(i, i) ~= ":" then
      error("expected colon")
    end
    i = skip(s, i + 1)
    local val
    val, i = decode(s, i)
    obj[key] = val
    i = skip(s, i)
    local c = s:sub(i, i)
    if c == "}" then
      return obj, i + 1
    end
    if c ~= "," then
      error("expected comma in object")
    end
    i = skip(s, i + 1)
  end
end

decode = function(s, i)
  i = skip(s, i or 1)
  local c = s:sub(i, i)
  if c == '"' then
    return decode_string(s, i)
  end
  if c == "{" then
    return decode_object(s, i)
  end
  if c == "[" then
    return decode_array(s, i)
  end
  if c == "t" and s:sub(i, i + 3) == "true" then
    return true, i + 4
  end
  if c == "f" and s:sub(i, i + 4) == "false" then
    return false, i + 5
  end
  if c == "n" and s:sub(i, i + 3) == "null" then
    return nil, i + 4
  end
  if c == "-" or c:match("%d") then
    return decode_number(s, i)
  end
  error("unexpected json at " .. i)
end

function json.decode(s)
  local v, i = decode(s, 1)
  i = skip(s, i)
  if i <= #s then
    error("trailing json")
  end
  return v
end

local encode

local function enc_str(s)
  s = s:gsub("\\", "\\\\"):gsub('"', '\\"'):gsub("\n", "\\n"):gsub("\r", "\\r"):gsub("\t", "\\t")
  return '"' .. s .. '"'
end

encode = function(v)
  local t = type(v)
  if v == nil then
    return "null"
  end
  if t == "boolean" then
    return v and "true" or "false"
  end
  if t == "number" then
    return tostring(v)
  end
  if t == "string" then
    return enc_str(v)
  end
  if t == "table" then
    local n = #v
    local is_arr = n > 0
    if is_arr then
      local parts = {}
      for i = 1, n do
        parts[i] = encode(v[i])
      end
      return "[" .. table.concat(parts, ",") .. "]"
    end
    local parts = {}
    for k, val in pairs(v) do
      if type(k) == "string" then
        parts[#parts + 1] = enc_str(k) .. ":" .. encode(val)
      end
    end
    table.sort(parts)
    return "{" .. table.concat(parts, ",") .. "}"
  end
  error("cannot encode " .. t)
end

json.encode = encode
return json
