local LrDialogs = import("LrDialogs")
local LrFileUtils = import("LrFileUtils")
local LrPathUtils = import("LrPathUtils")
local LrSocket = import("LrSocket")
local LrTasks = import("LrTasks")
local LrFunctionContext = import("LrFunctionContext")
local LrDevelopController = import("LrDevelopController")
local LrApplicationView = import("LrApplicationView")
local LrSelection = import("LrSelection")
local LrApplication = import("LrApplication")

local Protocol = require("Protocol")
local Commands = require("Commands")
local json = require("json")

local running = true
local sendSocket = nil
local receiveAuthed = false
local recvBuf = ""
local state = Commands.default_state()

local function config_path()
  local appdata = os.getenv("APPDATA")
  if appdata then
    return LrPathUtils.child(LrPathUtils.child(appdata, "LumenDeck"), "config.json")
  end
  return LrPathUtils.child(_PLUGIN.path, "pairing.json")
end

local function load_config()
  local path = config_path()
  local cfg = { token = "", lightroomPort = 19842, lightroomListenPort = 19843 }
  if LrFileUtils.exists(path) then
    local fh = io.open(path, "r")
    if fh then
      local body = fh:read("*a")
      fh:close()
      local ok, parsed = pcall(json.decode, body)
      if ok and type(parsed) == "table" then
        cfg.token = parsed.token or cfg.token
        cfg.lightroomPort = parsed.lightroomPort or cfg.lightroomPort
        cfg.lightroomListenPort = parsed.lightroomListenPort or cfg.lightroomListenPort
      end
    end
  end
  return cfg
end

local function sdk()
  return {
    LrDevelopController = LrDevelopController,
    LrApplicationView = {
      switchToModule = function(mod)
        LrApplicationView.switchToModule(mod)
      end,
      copySettings = function()
        pcall(function()
          LrApplicationView.copySettings()
        end)
      end,
      pasteSettings = function()
        pcall(function()
          LrApplicationView.pasteSettings()
        end)
      end,
      toggleCrop = function()
        pcall(function()
          LrApplicationView.toggleCrop()
        end)
      end,
      toggleLoupeView = function(which)
        pcall(function()
          LrApplicationView.toggleLoupeView(which)
        end)
      end,
    },
    LrSelection = LrSelection,
    LrRating = {
      set = function(stars)
        local cat = LrApplication.activeCatalog()
        local photo = cat:getTargetPhoto()
        if photo then
          cat:withWriteAccessDo("LumenDeck rating", function()
            photo:setRawMetadata("rating", stars)
          end)
        end
      end,
    },
    LrFlag = {
      set = function(flag)
        local cat = LrApplication.activeCatalog()
        local photo = cat:getTargetPhoto()
        if photo then
          local pick = 0
          if flag == "pick" then
            pick = 1
          elseif flag == "reject" then
            pick = -1
          end
          cat:withWriteAccessDo("LumenDeck flag", function()
            photo:setRawMetadata("pickStatus", pick)
          end)
        end
      end,
    },
    LrApplication = {
      applyPreset = function(name)
        local cat = LrApplication.activeCatalog()
        if not cat then
          return
        end
        local photo = cat:getTargetPhoto()
        if not photo then
          return
        end
        local preset = nil
        local function walk(folder)
          if preset or not folder then
            return
          end
          pcall(function()
            for _, p in ipairs(folder:getDevelopPresets() or {}) do
              if p:getName() == name then
                preset = p
                break
              end
            end
          end)
          if preset then
            return
          end
          pcall(function()
            local kids = folder.getChildFolders and folder:getChildFolders()
            for _, child in ipairs(kids or {}) do
              walk(child)
            end
          end)
        end
        pcall(function()
          for _, folder in ipairs(LrApplication.developPresetFolders() or {}) do
            walk(folder)
            if preset then
              break
            end
          end
        end)
        cat:withWriteAccessDo("LumenDeck preset", function()
          if preset then
            photo:applyDevelopPreset(preset)
          else
            pcall(function()
              photo:applyDevelopPresetByName(name)
            end)
          end
        end)
      end,
    },
  }
end

local function send(msg)
  if sendSocket then
    sendSocket:send(Protocol.encode_line(msg))
  end
end

-- Deck plugin: listens on lightroomPort (LR send-socket connects and auths).
-- Deck plugin: connects to lightroomListenPort and sends auth, then cmds.
-- Results go back on the send socket. Catalog writes use withWriteAccessDo
-- from an LrTasks async task (required for rating/flag/preset).
local function handle_line(line)
  local ok, msg = pcall(Protocol.decode, line)
  if not ok then
    send(Protocol.auth_error("invalid json"))
    return
  end
  if msg.type == "auth" then
    local cfg = load_config()
    if msg.app ~= "lightroom-classic" or not Protocol.check_token(msg.token, cfg.token) then
      receiveAuthed = false
      send(Protocol.auth_error("unauthorized"))
      return
    end
    receiveAuthed = true
    send(Protocol.auth_ok())
    send(Protocol.state(Commands.snapshot(state)))
    return
  end
  if not receiveAuthed then
    send(Protocol.auth_error("unauthorized"))
    return
  end
  if msg.type == "ping" then
    send({ v = 1, type = "pong" })
    return
  end
  if msg.type == "cmd" then
    local result = Commands.handle(state, msg.cmd, msg.params or {}, sdk())
    send(Protocol.result(msg.id, result.ok, result.data, result.error))
    if result.ok then
      send(Protocol.state(result.data))
    end
  end
end

local function on_receive(_sock, message)
  local lines
  recvBuf, lines = Protocol.push_chunk(recvBuf, message)
  local captured = lines
  LrTasks.startAsyncTask(function()
    for i = 1, #captured do
      handle_line(captured[i])
    end
  end)
end

LrTasks.startAsyncTask(function()
  local cfg = load_config()
  if cfg.token == "" then
    LrDialogs.message("LumenDeck", "No pairing token found. Copy %APPDATA%\\LumenDeck\\config.json next to this plugin as pairing.json, then reload.")
  end

  LrFunctionContext.callWithContext("lumendeck", function(context)
    sendSocket = LrSocket.bind({
      functionContext = context,
      plugin = _PLUGIN,
      port = cfg.lightroomPort,
      mode = "send",
      onConnecting = function(_sock, _ip) end,
      onConnected = function(sock, _ip)
        sendSocket = sock
        send({ v = 1, type = "auth", token = cfg.token, app = "lightroom-classic" })
      end,
      onClosed = function(_sock)
        sendSocket = nil
      end,
      onError = function(_sock, err)
        sendSocket = nil
      end,
    })

    LrSocket.bind({
      functionContext = context,
      plugin = _PLUGIN,
      port = cfg.lightroomListenPort,
      mode = "receive",
      onMessage = on_receive,
      onClosed = function(_sock)
        receiveAuthed = false
        recvBuf = ""
      end,
      onError = function(_sock, err) end,
    })

    while running do
      LrTasks.sleep(0.5)
    end
  end)
end)

_G.LumenDeckShutdown = function()
  running = false
  if sendSocket then
    pcall(function()
      sendSocket:close()
    end)
  end
end
