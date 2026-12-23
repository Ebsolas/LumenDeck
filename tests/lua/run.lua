local function dirname(p)
  return p:match("^(.*)[/\\]") or "."
end
local src = debug.getinfo(1, "S").source
if src:sub(1, 1) == "@" then
  src = src:sub(2)
end
local testdir = dirname(src)
local root = dirname(dirname(testdir))
package.path = root .. "/src/lightroom/LumenDeck.lrplugin/?.lua;" .. package.path

local Clamp = require("Clamp")
local Protocol = require("Protocol")
local Commands = require("Commands")
local json = require("json")

local failed = 0
local function fail(msg)
  failed = failed + 1
  io.stderr:write(msg .. "\n")
end

local function eq(a, b, msg)
  if a ~= b then
    fail((msg or "assert") .. ": " .. tostring(a) .. " ~= " .. tostring(b))
  end
end

-- Clamp / pages
eq(Clamp.apply_delta(Clamp.spec("exposure"), 0, 1), 0.05, "exposure step")
eq(Clamp.apply_set(Clamp.spec("contrast"), 500), 100, "contrast max")
eq(Clamp.apply_set(Clamp.spec("contrast"), -500), -100, "contrast min")
eq(Clamp.param_for_slot(0, 0), "exposure", "slot0")
eq(Clamp.param_for_slot(1, 0), "whites", "page1")
eq(Clamp.page_wrap(-1), 3, "wrap")
eq(Clamp.page_wrap(4), 0, "wrap4")

for id, spec in pairs(Clamp.SLIDERS) do
  local v = Clamp.apply_delta(spec, spec.reset, 1)
  if v < spec.min or v > spec.max then
    fail("slider out of range " .. id)
  end
end

-- Protocol
local line = Protocol.encode_line({ v = 1, type = "ping" })
eq(line:sub(-1), "\n", "newline")
local msg = Protocol.decode(line)
eq(msg.type, "ping", "decode ping")

local ok, err = pcall(Protocol.decode, "{}")
eq(ok, false, "reject empty object")

eq(Protocol.check_token("abc", "abc"), true, "token ok")
eq(Protocol.check_token("abc", "abd"), false, "token bad")
eq(Protocol.check_token("ab", "abc"), false, "token len")

local auth = Protocol.decode('{"v":1,"type":"auth","token":"t","app":"lightroom-classic"}')
eq(auth.app, "lightroom-classic", "auth app")

-- Commands with stubbed Lr*
local stub = { _next = 0, _prev = 0 }
stub.LrDevelopController = {
  values = {},
  setValue = function(param, value)
    stub.LrDevelopController.values[param] = value
  end,
  getValue = function(param)
    return stub.LrDevelopController.values[param]
  end,
  resetToDefault = function(param)
    stub.LrDevelopController.values[param] = 0
  end,
}
stub.LrSelection = {
  nextPhoto = function()
    stub._next = (stub._next or 0) + 1
  end,
  previousPhoto = function()
    stub._prev = (stub._prev or 0) + 1
  end,
}
stub.LrRating = {
  set = function(s)
    stub._rating = s
  end,
}
stub.LrFlag = {
  set = function(f)
    stub._flag = f
  end,
}
stub.LrApplicationView = {
  switchToModule = function(m)
    stub._mod = m
  end,
  copySettings = function()
    stub._copy = true
  end,
  pasteSettings = function()
    stub._paste = true
  end,
  toggleCrop = function()
    stub._crop = true
  end,
  toggleLoupeView = function()
    stub._ba = true
  end,
}
stub.LrApplication = {
  applyPreset = function(n)
    stub._preset = n
  end,
}

local state = Commands.default_state()
local r = Commands.handle(state, "lr.slider.adjust", { slot = 0, ticks = 2 }, stub)
eq(r.ok, true, "adjust ok")
eq(state.values.exposure, 0.1, "exposure after 2 ticks")
eq(stub.LrDevelopController.values.Exposure, 0.1, "lr setValue")

r = Commands.handle(state, "lr.slider.reset", { slot = 0 }, stub)
eq(r.ok, true, "reset")
eq(state.values.exposure, 0, "reset value")

r = Commands.handle(state, "lr.page.cycle", { delta = 1 }, stub)
eq(state.page, 1, "page")

r = Commands.handle(state, "lr.rating.set", { stars = 4 }, stub)
eq(stub._rating, 4, "rating stub")

r = Commands.handle(state, "lr.flag.set", { flag = "pick" }, stub)
eq(stub._flag, "pick", "flag")

r = Commands.handle(state, "lr.photo.next", {}, stub)
eq(stub._next, 1, "next")

r = Commands.handle(state, "lr.preset.apply", { name = "My Preset" }, stub)
eq(stub._preset, "My Preset", "preset")

r = Commands.handle(state, "lr.module.set", { module = "library" }, stub)
eq(stub._mod, "grid", "module")

r = Commands.handle(state, "lr.nope", {}, stub)
eq(r.ok, false, "unknown cmd")

-- Line buffer: partial JSON, then complete lines
local buf, lines = Protocol.push_chunk("", '{"v":1,"type":"ping"')
eq(#lines, 0, "partial has no line")
buf, lines = Protocol.push_chunk(buf, "}\n{\"v\":1,\"type\":\"pong\"}\n")
eq(#lines, 2, "two complete lines")
eq(Protocol.decode(lines[1]).type, "ping", "first line ping")
eq(Protocol.decode(lines[2]).type, "pong", "second line pong")
buf, lines = Protocol.push_chunk("", '{"v":1,"type":"ping"}')
eq(#lines, 1, "complete JSON without newline")
eq(Protocol.decode(lines[1]).type, "ping", "no-nl ping")

-- Auto tone reads back real slider values
stub.LrDevelopController.setValue = function(param, value)
  if param == "AutoTone" then
    stub.LrDevelopController.values.Exposure = 0.4
    stub.LrDevelopController.values.Contrast = 22
  else
    stub.LrDevelopController.values[param] = value
  end
end
r = Commands.handle(state, "lr.autoTone", {}, stub)
eq(r.ok, true, "auto tone ok")
eq(state.values.exposure, 0.4, "auto tone exposure readback")
eq(state.values.contrast, 22, "auto tone contrast readback")

-- json roundtrip
local enc = json.encode({ v = 1, type = "cmd", id = "1", cmd = "lr.reset", params = { a = 1 } })
local dec = json.decode(enc)
eq(dec.cmd, "lr.reset", "json")

if failed > 0 then
  os.exit(1)
end
print("lua tests ok")
