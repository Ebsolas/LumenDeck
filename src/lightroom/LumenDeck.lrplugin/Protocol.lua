local json = require("json")
local Protocol = {}

function Protocol.encode(msg)
  msg.v = msg.v or 1
  return json.encode(msg)
end

function Protocol.encode_line(msg)
  return Protocol.encode(msg) .. "\n"
end

-- Buffer TCP/LrSocket chunks into complete JSON lines. LrSocket onMessage
-- may deliver a partial line, several lines, or one JSON object with no newline.
function Protocol.push_chunk(buffer, chunk)
  buffer = (buffer or "") .. (chunk or "")
  local lines = {}
  while true do
    local s, e = buffer:find("\n", 1, true)
    if not s then
      break
    end
    local line = buffer:sub(1, s - 1):gsub("\r$", "")
    buffer = buffer:sub(e + 1)
    if line ~= "" then
      lines[#lines + 1] = line
    end
  end
  if #lines == 0 and buffer ~= "" then
    local trimmed = buffer:match("^%s*(.-)%s*$") or ""
    if trimmed:sub(1, 1) == "{" then
      local ok = pcall(Protocol.decode, trimmed)
      if ok then
        lines[1] = trimmed
        buffer = ""
      end
    end
  end
  return buffer, lines
end

function Protocol.decode(line)
  if not line or line == "" then
    error("empty message")
  end
  line = line:gsub("\r$", ""):gsub("^\239\187\191", "")
  local msg = json.decode(line)
  if type(msg) ~= "table" then
    error("message must be an object")
  end
  if msg.v ~= 1 then
    error("unsupported protocol version")
  end
  if type(msg.type) ~= "string" then
    error("missing type")
  end
  return msg
end

function Protocol.check_token(provided, expected)
  if type(provided) ~= "string" or type(expected) ~= "string" then
    return false
  end
  if #provided ~= #expected then
    return false
  end
  local diff = 0
  for i = 1, #expected do
    diff = bit and bit.bxor(diff, bit.bxor(provided:byte(i), expected:byte(i))) or
      ((provided:byte(i) ~= expected:byte(i)) and 1 or diff)
  end
  if bit then
    return diff == 0
  end
  return provided == expected
end

function Protocol.auth_ok()
  return { v = 1, type = "auth_ok" }
end

function Protocol.auth_error(err)
  return { v = 1, type = "auth_error", error = err or "unauthorized" }
end

function Protocol.result(id, ok, data, err)
  return { v = 1, type = "result", id = id, ok = ok and true or false, data = data, error = err }
end

function Protocol.state(data)
  return { v = 1, type = "state", app = "lightroom-classic", data = data }
end

return Protocol
