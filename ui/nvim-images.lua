-- Runs inside nvim, sent there once a second by mathterm (images.rs). Reserves rows for the images a note links to, as
-- virtual lines holding the markers ui/images.js draws over: not part of the file, its undo history or `modified`.
-- In: { owner, expire = ms, cell = { w, h }, known = { [path] = { id, w, h } } }, sizes in pixels. Returns JSON { paths = { ... } }: every image
-- linked in a markdown window of this tab, so mathterm can load the ones it doesn't know and call again.
local args = ...
-- How long the rows stay without another call: mathterm quit, crashed, or its tmux client detached.
local expire = args.expire or 5000
local ns = vim.api.nvim_create_namespace('mathterm_images')

-- Each call loads this file anew, so what it has to remember is global.
local state = _G.mathterm_images or { timer = vim.uv.new_timer() }
_G.mathterm_images = state

-- nvim 0.12 leaves rows on screen that were cut off by the bottom of the window when they're removed.
local function redraw(buf)
  if not pcall(vim.api.nvim__redraw, { buf = buf, valid = false }) then -- not a stable function
    vim.cmd('redraw!')
  end
end

local function clear()
  state.owner = nil
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(buf) and #vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, { limit = 1 }) > 0 then
      vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
      redraw(buf)
    end
  end
end

-- The markers have the background's color: another terminal showing this nvim gets blank rows, not markers.
local function set_highlight()
  local bg = vim.api.nvim_get_hl(0, { name = 'Normal', link = false }).bg
  if state.bg ~= (bg or 'none') then
    state.bg = bg or 'none'
    vim.api.nvim_set_hl(0, 'MathtermImage', bg and { fg = bg } or { link = 'NonText' })
  end
end

-- JSON can't hold anything else: one such path would cost the note all its images.
local function is_utf8(s)
  return (pcall(vim.fn.json_encode, s))
end

-- The absolute path a line's image link names, if the line is nothing but that link, and whether to center the image:
-- `![alt|center](path)`.
local function linked(line, dir)
  local alt, path = line:match('^%s*!%[([^%]]*)%](%b())%s*$')
  path = path and vim.trim(path:sub(2, -2))
  if not path then
    return nil
  end
  path = path:match('^(.-)%s+"[^"]*"$') or path:match("^(.-)%s+'[^']*'$") or path -- its title
  path = path:match('^<(.*)>$') or path
  if path == '' or path:match('^%a[%w+.-]*:') then -- https:, data:
    return nil
  end
  local function absolute(p)
    return vim.fs.normalize(p:match('^[/~]') and p or dir .. '/' .. p, { expand_env = false })
  end
  local as_written = absolute(path)
  if path:find('%%%x%x') and not vim.uv.fs_stat(as_written) then
    local decoded = vim.uri_decode(path)
    as_written = is_utf8(decoded) and absolute(decoded) or as_written
  end
  if not is_utf8(as_written) then
    return nil
  end
  return as_written, alt:lower():match('|%s*center%s*$') ~= nil
end

-- { { line (from 0), path, center } } for a buffer, outside fenced code.
-- ponytail: reads the whole buffer every call; remember it by changedtick if huge notes make that slow.
local function links(buf)
  local name = vim.api.nvim_buf_get_name(buf)
  local dir = name ~= '' and vim.fs.dirname(name) or vim.fn.getcwd()
  local found, fence = {}, nil
  for i, line in ipairs(vim.api.nvim_buf_get_lines(buf, 0, -1, false)) do
    local ticks, rest = line:match('^%s*(```+)(.*)$')
    if not ticks then
      ticks, rest = line:match('^%s*(~~~+)(.*)$')
    end
    if fence then
      if ticks and ticks:sub(1, #fence) == fence and not rest:find('%S') then
        fence = nil
      end
    elseif ticks and not (ticks:find('`') and rest:find('`')) then -- ```code``` on one line isn't a block
      fence = ticks
    else
      local path, center = linked(line, dir)
      if path then
        table.insert(found, { line = i - 1, path = path, center = center })
      end
    end
  end
  return found
end

-- The markers for an image in a text area of `width` x `height` cells; none if there's no room for one.
local function markers(image, width, height, center)
  local cw, ch = args.cell[1], args.cell[2]
  local cols = math.min(math.ceil(image.w / cw), width)
  local rows = math.max(1, math.ceil(math.min(image.w, cols * cw) * image.h / image.w / ch))
  local most = math.max(1, math.floor(height / 2))
  if rows > most then
    rows = most
    cols = math.max(1, math.floor(rows * ch * image.w / image.h / cw))
  end
  local out = {}
  for row = 1, rows do
    out[row] = ('[mt-img %s %d/%dx%d]'):format(image.id, row, rows, cols)
  end
  local room = width - #out[rows]
  if room < 0 then
    return nil
  end
  -- The marker starts where the image does, and can be the longer one.
  local indent = center and math.min(math.floor((width - cols) / 2), room) or 0
  return vim.tbl_map(function(marker)
    return { { (' '):rep(indent) .. marker, 'MathtermImage' } }
  end, out)
end

-- Makes the reserved rows in `buf` those of `wanted` (line -> markers), leaving the ones that are right alone.
local function reserve(buf, wanted)
  local removed = false
  for _, mark in ipairs(vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, { details = true })) do
    local id, line, rows = mark[1], mark[2], mark[4].virt_lines
    -- the first marker names the image, its size and its place
    if wanted[line] and rows and rows[1][1][1] == wanted[line][1][1][1] then
      wanted[line] = nil
    else
      vim.api.nvim_buf_del_extmark(buf, ns, id)
      removed = true
    end
  end
  for line, rows in pairs(wanted) do
    vim.api.nvim_buf_set_extmark(buf, ns, line, 0, { virt_lines = rows })
  end
  if removed then
    redraw(buf)
  end
end

-- A buffer has its rows once, so in several windows the smallest one decides.
local buffers = {}
for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
  local buf = vim.api.nvim_win_get_buf(win)
  local width = vim.api.nvim_win_get_width(win) - vim.fn.getwininfo(win)[1].textoff
  local height = vim.api.nvim_win_get_height(win)
  local b = buffers[buf] or { width = width, height = height }
  buffers[buf] = { width = math.min(b.width, width), height = math.min(b.height, height) }
end

-- Two mathterm windows can show this nvim (one tmux session, two clients), with other cell sizes: the first one decides.
local mine = state.owner == nil or state.owner == args.owner -- `clear` forgets the owner
if mine then
  state.owner = args.owner
  state.timer:start(expire, 0, vim.schedule_wrap(clear))
  set_highlight()
end

local paths, seen = {}, {}
for buf, size in vim.spairs(buffers) do
  local wanted = {}
  if vim.bo[buf].filetype:match('^markdown') and vim.bo[buf].buftype == '' then
    for _, link in ipairs(links(buf)) do
      if not seen[link.path] then
        seen[link.path] = true
        table.insert(paths, link.path)
      end
      local image = args.known[link.path]
      wanted[link.line] = image and markers(image, size.width, size.height, link.center)
    end
  end
  if mine then
    reserve(buf, wanted)
  end
end
return vim.fn.json_encode({ paths = paths })
