local Clamp = {}

Clamp.SLIDERS = {
  exposure = { id = "exposure", lrParam = "Exposure", label = "Exposure", min = -5, max = 5, step = 0.05, reset = 0, decimals = 2 },
  contrast = { id = "contrast", lrParam = "Contrast", label = "Contrast", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  highlights = { id = "highlights", lrParam = "Highlights", label = "Highlights", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  shadows = { id = "shadows", lrParam = "Shadows", label = "Shadows", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  whites = { id = "whites", lrParam = "Whites", label = "Whites", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  blacks = { id = "blacks", lrParam = "Blacks", label = "Blacks", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  temperature = { id = "temperature", lrParam = "Temperature", label = "Temp", min = 2000, max = 50000, step = 50, reset = 5500, decimals = 0 },
  tint = { id = "tint", lrParam = "Tint", label = "Tint", min = -150, max = 150, step = 1, reset = 0, decimals = 0 },
  vibrance = { id = "vibrance", lrParam = "Vibrance", label = "Vibrance", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  saturation = { id = "saturation", lrParam = "Saturation", label = "Saturation", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  texture = { id = "texture", lrParam = "Texture", label = "Texture", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  clarity = { id = "clarity", lrParam = "Clarity", label = "Clarity", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
  dehaze = { id = "dehaze", lrParam = "Dehaze", label = "Dehaze", min = -100, max = 100, step = 1, reset = 0, decimals = 0 },
}

Clamp.PAGES = {
  { id = "tone", label = "Tone", slots = { "exposure", "contrast", "highlights", "shadows" } },
  { id = "range", label = "Range", slots = { "whites", "blacks", "texture", "clarity" } },
  { id = "color", label = "Color", slots = { "temperature", "tint", "vibrance", "saturation" } },
  { id = "presence", label = "Presence", slots = { "dehaze", "texture", "clarity", "saturation" } },
}

function Clamp.clamp(v, min, max)
  if v < min then return min end
  if v > max then return max end
  return v
end

function Clamp.round(v, decimals)
  if decimals <= 0 then
    return math.floor(v + 0.5)
  end
  local f = 10 ^ decimals
  return math.floor(v * f + 0.5) / f
end

function Clamp.apply_delta(spec, current, ticks)
  return Clamp.round(Clamp.clamp(current + ticks * spec.step, spec.min, spec.max), spec.decimals)
end

function Clamp.apply_set(spec, value)
  return Clamp.round(Clamp.clamp(value, spec.min, spec.max), spec.decimals)
end

function Clamp.page_wrap(i)
  local n = #Clamp.PAGES
  return ((i % n) + n) % n
end

function Clamp.param_for_slot(page, slot)
  local p = Clamp.PAGES[Clamp.page_wrap(page) + 1]
  local id = p.slots[slot + 1]
  if not id then error("slot out of range") end
  return id
end

function Clamp.spec(id)
  local s = Clamp.SLIDERS[id]
  if not s then error("unknown slider: " .. tostring(id)) end
  return s
end

return Clamp
