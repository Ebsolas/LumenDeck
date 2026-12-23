local Clamp = require("Clamp")

local Commands = {}

local function snapshot(state)
  local pageIndex = Clamp.page_wrap(state.page or 0)
  local page = Clamp.PAGES[pageIndex + 1]
  local slots = {}
  for i, id in ipairs(page.slots) do
    local spec = Clamp.spec(id)
    slots[i] = { id = id, label = spec.label, value = state.values[id], lrParam = spec.lrParam }
  end
  return {
    page = pageIndex,
    pageId = page.id,
    pageLabel = page.label,
    values = state.values,
    rating = state.rating,
    flag = state.flag,
    module = state.module,
    crop = state.crop,
    beforeAfter = state.beforeAfter,
    photoIndex = state.photoIndex,
    lastPreset = state.lastPreset,
    slots = slots,
  }
end

function Commands.default_state()
  local values = {}
  for id, spec in pairs(Clamp.SLIDERS) do
    values[id] = spec.reset
  end
  return {
    page = 0,
    values = values,
    rating = 0,
    flag = "unflag",
    module = "develop",
    crop = false,
    beforeAfter = false,
    photoIndex = 0,
    lastPreset = "",
  }
end

local function resolve_param(state, params)
  if type(params.param) == "string" and params.param ~= "" then
    return params.param
  end
  if type(params.slot) == "number" then
    return Clamp.param_for_slot(state.page, params.slot)
  end
  error("param or slot required")
end

local function apply_to_lr(sdk, spec, value)
  if sdk and sdk.LrDevelopController then
    sdk.LrDevelopController.setValue(spec.lrParam, value)
  end
end

local function read_from_lr(sdk, spec, fallback)
  if sdk and sdk.LrDevelopController and sdk.LrDevelopController.getValue then
    local v = sdk.LrDevelopController.getValue(spec.lrParam)
    if type(v) == "number" then
      return v
    end
  end
  return fallback
end

function Commands.sync_from_lr(state, sdk)
  if sdk and sdk.LrDevelopController and sdk.LrDevelopController.startTracking then
    pcall(function()
      sdk.LrDevelopController.startTracking()
    end)
  end
  for id, spec in pairs(Clamp.SLIDERS) do
    state.values[id] = read_from_lr(sdk, spec, state.values[id] or spec.reset)
  end
  return state
end

function Commands.handle(state, cmd, params, sdk)
  params = params or {}
  local ticks = tonumber(params.ticks) or 0

  local function ok()
    return { ok = true, data = snapshot(state) }
  end

  if cmd == "lr.slider.adjust" then
    local id = resolve_param(state, params)
    local spec = Clamp.spec(id)
    local current = read_from_lr(sdk, spec, state.values[id] or spec.reset)
    state.values[id] = Clamp.apply_delta(spec, current, ticks)
    apply_to_lr(sdk, spec, state.values[id])
    state.values[id] = read_from_lr(sdk, spec, state.values[id])
    return ok()
  elseif cmd == "lr.slider.set" then
    local id = resolve_param(state, params)
    local spec = Clamp.spec(id)
    state.values[id] = Clamp.apply_set(spec, tonumber(params.value) or spec.reset)
    apply_to_lr(sdk, spec, state.values[id])
    state.values[id] = read_from_lr(sdk, spec, state.values[id])
    return ok()
  elseif cmd == "lr.slider.reset" then
    local id = resolve_param(state, params)
    local spec = Clamp.spec(id)
    if sdk and sdk.LrDevelopController and sdk.LrDevelopController.resetToDefault then
      sdk.LrDevelopController.resetToDefault(spec.lrParam)
      state.values[id] = read_from_lr(sdk, spec, spec.reset)
    else
      state.values[id] = spec.reset
    end
    return ok()
  elseif cmd == "lr.page.cycle" then
    state.page = Clamp.page_wrap((state.page or 0) + (tonumber(params.delta) or 1))
    return ok()
  elseif cmd == "lr.page.set" then
    state.page = Clamp.page_wrap(tonumber(params.page) or 0)
    return ok()
  elseif cmd == "lr.rating.set" then
    local stars = tonumber(params.stars)
    if not stars or stars < 0 or stars > 5 or stars % 1 ~= 0 then
      return { ok = false, error = "stars must be 0-5" }
    end
    state.rating = stars
    if sdk and sdk.LrRating then
      sdk.LrRating.set(stars)
    end
    return ok()
  elseif cmd == "lr.flag.set" then
    local flag = params.flag
    if flag ~= "pick" and flag ~= "reject" and flag ~= "unflag" then
      return { ok = false, error = "bad flag" }
    end
    state.flag = flag
    if sdk and sdk.LrFlag then
      sdk.LrFlag.set(flag)
    end
    return ok()
  elseif cmd == "lr.photo.next" then
    state.photoIndex = (state.photoIndex or 0) + 1
    if sdk and sdk.LrSelection then
      sdk.LrSelection.nextPhoto()
    end
    return ok()
  elseif cmd == "lr.photo.previous" then
    state.photoIndex = (state.photoIndex or 0) - 1
    if sdk and sdk.LrSelection then
      sdk.LrSelection.previousPhoto()
    end
    return ok()
  elseif cmd == "lr.settings.copy" then
    if sdk and sdk.LrApplicationView then
      sdk.LrApplicationView.copySettings()
    end
    local data = snapshot(state)
    data.copied = true
    return { ok = true, data = data }
  elseif cmd == "lr.settings.paste" then
    if sdk and sdk.LrApplicationView then
      sdk.LrApplicationView.pasteSettings()
    end
    local data = snapshot(state)
    data.pasted = true
    return { ok = true, data = data }
  elseif cmd == "lr.beforeAfter.toggle" then
    state.beforeAfter = not state.beforeAfter
    if sdk and sdk.LrApplicationView and sdk.LrApplicationView.toggleLoupeView then
      sdk.LrApplicationView.toggleLoupeView("before")
    end
    return ok()
  elseif cmd == "lr.autoTone" then
    if sdk and sdk.LrDevelopController and sdk.LrDevelopController.setValue then
      pcall(function()
        sdk.LrDevelopController.setValue("AutoTone", true)
      end)
    end
    Commands.sync_from_lr(state, sdk)
    return ok()
  elseif cmd == "lr.reset" then
    for id, spec in pairs(Clamp.SLIDERS) do
      if sdk and sdk.LrDevelopController and sdk.LrDevelopController.resetToDefault then
        sdk.LrDevelopController.resetToDefault(spec.lrParam)
      else
        state.values[id] = spec.reset
      end
    end
    Commands.sync_from_lr(state, sdk)
    return ok()
  elseif cmd == "lr.crop.toggle" then
    state.crop = not state.crop
    if sdk and sdk.LrApplicationView then
      sdk.LrApplicationView.toggleCrop()
    end
    return ok()
  elseif cmd == "lr.preset.apply" then
    local name = params.name
    if type(name) ~= "string" or name == "" then
      return { ok = false, error = "preset name required" }
    end
    state.lastPreset = name
    if sdk and sdk.LrApplication then
      sdk.LrApplication.applyPreset(name)
    end
    return ok()
  elseif cmd == "lr.module.set" then
    local module = params.module
    if module ~= "library" and module ~= "develop" then
      return { ok = false, error = "module must be library|develop" }
    end
    state.module = module
    if sdk and sdk.LrApplicationView then
      sdk.LrApplicationView.switchToModule(module == "library" and "grid" or "develop")
    end
    return ok()
  end
  return { ok = false, error = "unknown lightroom command: " .. tostring(cmd) }
end

Commands.snapshot = snapshot
return Commands
