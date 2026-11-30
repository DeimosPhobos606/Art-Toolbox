# Hand Paint — development roadmap

Current application: v0.5 alpha. Pending v0.4.2 QA remains open. Initial layers, brush and local project implementation landed; full physical-device QA pending.
Canonical app: https://deimosphobos606.github.io/Art-Toolbox/hand-paint/
Independent from Art Toolbox. Preserve current PWA identity/scope and Three.js pin. Do not reinstall PWA or clear website data as a routine update procedure.

## Pending QA — v0.4.2
User will test on physical iPad; no PASS implied.
- [ ] Fast short and long strokes; input responsiveness, small/large brush.
- [ ] No accidental paint on unrelated UV islands, near seams and silhouette.
- [ ] Seam crossing; distinguish CPU center-ray/island clipping limitations from GPU visibility.
- [ ] Overlaps offset by +1 and -1 UV; 2D folded UV display and exported PNG; shared texels share paint.
- [ ] Opacity 0/10/25/50/100%, eraser, repeated strokes, undo/redo.
- [ ] Regression: PWA launch, OBJ/FBX/GLB import, texture resizing, Lit/Wire, gestures.
- [ ] Boundary/negative tests: dense layers, tiny/large strokes, overlapping UVs, no-UV mesh, interruption mid-stroke.

## Layers update (proposed v0.5)
- Tree with folders/nested folders; isolated Normal groups and Pass Through semantics; group opacity semantics must be explicitly defined.
- Reorder/reparent, thumbnails, duplicate, rename, merge, visibility, layer lock, alpha lock; undo/redo for structural edits.
- Canvas2D blend modes: Normal, Multiply, Screen, Overlay, Soft Light, Hard Light, Color Dodge/Burn, Darken/Lighten, Difference, Exclusion, Hue, Saturation, Color, Luminosity, Add (lighter).
- Cache unchanged subtrees/regions; distinguish isolated and pass-through compositing.
- Clipping masks and layer masks feasible; schedule after core if needed. Adjustment layers later.

## Brushes update (proposed v0.6)
- Dedicated Brushes panel; move softness out of global settings.
- Presets: Hard Round, Soft Round, Flat, Tapered, Dry, Textured.
- Size, opacity, flow (separate from opacity), softness/hardness, spacing, shape, rotation/direction, jitter/scatter, pressure size/opacity/curve, stabilization, PNG alpha import, user presets.
- CPU default; GPU experimental until performance verified. Evaluate Canvas2D first; Perfect Freehand, libmypaint/WASM and Kleki are references, not adopted dependencies.
- Defer smudge/wet mix, ABR/Procreate import, full GPU pipeline, complex filters.

## Persistence — proposed prerequisite / foundation
Implement before substantial feature expansion; exact release numbering to be confirmed. No server required.
- Separate IndexedDB namespace for Hand Paint; project metadata, binary model source, immutable layer image blobs, brush alpha blobs, thumbnails and versioned revision manifests. Store stable IDs, schema version, layer tree, blend/opacity/visibility/lock properties, resolution, active layer, camera, view and current brush/color. Preserve original source bytes including OBJ polygon topology, UV offsets and format. Model source dependencies not currently supported by importer.
- Autosave changed completed strokes and structural edits after short idle debounce (suggest 2–5 s); checkpoint target every 30 s with pending changes, not during the input hot path; best-effort on visibilitychange hidden. Serialize saves, use immutable snapshots/version counters and never clear dirty state for edits made during save. Do not rely on beforeunload.
- Prepare PNG blobs outside transaction; atomically commit revision manifest and new blobs, keep current and previous valid revisions; garbage collect only unreferenced blobs. Restore previous if current invalid. Show saving/saved/error status only after transaction completion. Do not promise zero loss for force quit mid-write.
- Detect IndexedDB and storage APIs; request navigator.storage.persist() if available; report actual result and storage usage estimate; handle quota/error without discarding unsaved work. Browser/PWA storage may be isolated and can be lost after removal or clearing data.
- Portable .hpaint ZIP v1: project.json + original model file + one PNG per paint layer + custom brush alpha files + thumbnail; version and stable references. Validate file sizes, dimensions, archive paths, schema and references before replacing current project; cap decompressed data. ZIP library candidate fflate (locally pinned), avoid recompressing PNG; no dependency added yet. Import/export via iPad Files/share/download, test in installed PWA. Undo history across sessions deferred.
- Project Gallery: New, Open, Rename, Duplicate, Delete with confirmation, thumbnails and saved timestamps; resume last project; export project backup independently of flattened PNG. No cloud integration initially; iCloud Drive/Yandex Disk via Files export if available, direct sync later.
- QA: reload, background/resume, forced termination after confirmed save, forced termination during save (previous revision intact), offline launch once dependencies cached, full storage, corrupted archive, unsupported schema, model with shifted UVs, layer metadata, backup roundtrip across devices, app upgrade preserving data, rapid strokes during save, duplicate project IDs. Measure save impact on Pencil latency and memory. Test actual iPad/browser; no claims of confirmed durability.

## References
- WebKit storage policy: https://webkit.org/blog/14403/updates-to-storage-policy/
- IndexedDB: https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
- Visibility lifecycle: https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event
- PNG Blob: https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob
- ZIP candidate: https://github.com/101arrowz/fflate

## v0.5 implementation / revised persistence requirement
User requires project files in iPad Files, not browser storage. No IndexedDB project storage. Configurable save reminders (off, 30s, 1/2/5/10 min), manual confirmation, native file picker where supported or share/download on iPad. PWA cannot silently write arbitrary iPad folders. .hpaint v1 is a bounded custom binary container with JSON manifest and PNG/model blobs (not ZIP); no persistent undo. Initial nested groups, blend modes, reorder/reparent via controls, thumbnails, structural undo, duplicate/rename/lock/alpha lock, limited Normal merge; pass-through at 100% only, non-100% switches to isolated Normal. CPU brush presets, flow/spacing/rotation/jitter/scatter/pressure/stabilization/PNG alpha and project-local custom presets. Still pending: drag-drop, group caching, clipping/layer masks, full GPU parity, gallery, native filesystem write access, physical iPad tests. Structural history retains canvas references; memory needs testing.

## v0.5.1 Brush Studio
- [ ] Live preview response on all controls, Apple Pencil draw pad pressure, replay previously drawn strokes, dark/light background, imported alpha and presets.
- [ ] Compare spacing/flow/pressure/stabilization in drawing pad and 2D texture at equivalent scale; compare 3D separately (UV distortion).
- [ ] Regression CPU speed, no extra dabs at high spacing, long fast stroke continuity, tiny brush, 0% opacity, preview does not alter project layer or undo.

## v0.5.2 tools and independent brush library
- [ ] Left tool rail, right size/opacity and context fill buttons; portrait/landscape fit.
- [ ] Eyedropper composite color independent of Lit, 2D/3D and shifted UV; fill whole layer, source OBJ polygon, UV island, undo, alpha lock, hidden/locked groups. FBX/GLB face fill is triangulated; 2D overlapping face picks first match. Shared texels cannot be painted independently.
- [ ] Brush thumbnails, global library persists across restart/new/open project, custom alpha retained separately per brush, export/import single/set, legacy migration, unavailable storage, duplicate names, invalid files and quota. No project data in browser database; only brush library.
- Selection, masking, isolate, transform and symmetry deferred for discussion; clone stamp and Dodge/Burn excluded. Blur/smudge deferred.

## v0.6 consolidated update — QA pending
- [ ] Demo quads / pole triangles; OBJ N-gon; FBX/GLB triangulated fallback; adjacent filled faces no interior AA crack; UV overlap/wrap; undo and alpha lock.
- [ ] UI scale 70/100/150, dialogs, rails, input coordinates; drag handles mouse/touch, nested folders, root, scroll, cancel/cycle guard, one undo.
- [ ] UV vs Camera projection, same custom alpha/Grain/dynamics, split/2D, screen size vs UV size, visibility and UV seams, rapid strokes and device performance. Camera needs WebGL2; Instant Preview only Camera, half resolution during stroke, full final readback. No guarantee of faster total stroke.
- [ ] Smudge and Blur on active layer, UV only (including when Camera selected), strength, pressure, lock/alpha lock, undo, island edges and transparency. Local patch approximation; source and destination clipped to the current UV island; overlapping texels still shared; no advanced paint mixing. Grain is tip-local repeat, not surface-anchored grain. Import/save/export grain with brushes, old .hbrush import, no project asset leakage.
- [ ] Palette creation, rename/delete, swatches, persistent global storage, export/import .hpalette, quick brush choices. Local settings/library independent of .hpaint.

## v0.6.1 QA
- [ ] All v0.6 untested cases retained. Compare UV and Camera at 512/1024, Instant off/on, fast sequential Pencil strokes, pressure taper and release, actual debug numbers, no hidden-surface regression. Test context loss and rendering error. Full readback remains. Check 8 ms input queue budget and complete final drain.
- [ ] Undo 5/12/25/50/100, trim oldest, redo shared limit, memory cap, transparent/alpha-locked strokes, full fill, group merge/delete restoration, resize clears history. Test small/long/wrapped strokes.
- [ ] Drag to root top/bottom, group center (closed/open), nested group, cancellation and cycle protection, scroll, one Undo/Redo, 70/150% UI scale. Folder opens on drop, not hover.
- [ ] Browser double tap/pinch on canvas, toolbars and sliders, no page zoom/scroll; internal orbit/pinch and two/three finger Undo/Redo preserved. Safari may override viewport for accessibility.
- [ ] Brush Studio sliders and final preview, Grain, hidden panel thumbnail refresh, nested group blend/opacity/pass-through and live painting. Verify PWA and file compatibility.

## 0.7 unified backend QA
- [ ] Same project with paint, nested folders, alpha locks and blend modes on CPU/GPU; switch both ways, cancel confirmation, compare PNG, no layer loss, old .hpaint save/open. Switch clears history. GPU UI stays in main view.
- [ ] 512/1024, UV/Camera, 3D/2D/Split, custom alpha/Grain, fill, eraser, pressure, fast strokes, hidden surfaces, tiled UV. Check readback count unchanged on ordinary strokes/undo. Smudge/Blur CPU fallback, eyedropper, manual thumbs, export/save readbacks expected.
- [ ] GPU max 12 paint layers; 48 MiB history cap; group nesting, duplicate/merge/delete/undo, GPU-to-CPU switching, context loss, resize/quality/new/open. CPU regressions and device speed. Filters/generators remain lab prototype, not part of 0.7 project format.

## 0.8 device QA (pending)
- [ ] GPU default and fallback; CPU legacy and GPU round-trip, no pixel loss; compare v0.7.
- [ ] All brush presets/alpha/grain/pressure, UV and Camera, seam protection, rapid strokes, 512/1024, 3D/2D/Split, pixel ratios 1/2.
- [ ] Tile undo/redo and history cap, cached nested folders, opacity/ordering, drag release, thumbnails, no unintentional pixel readback.
- [ ] HSL/contrast/levels/blur/sharpen, AO/curvature maps, black/white mask and folder effects, effect order, v1/v2 save and open, CPU preservation, resize, missing map and invalid file.
- [ ] Actual GPU/CPU timers and frame latency on iPad; compare quality Fast vs Balanced. Camera/filters still full texture, CPU Smudge/Blur/mask painting; GPU profiling optional.

## v0.9 device verification
- [ ] Fresh startup GPU preflight; CPU fallback; old project and old brush preset load; save/open v3 with images, mask stacks and clipping; malformed input rejected.
- [ ] Relative Size/Opacity: touch at top/middle/bottom does not jump. Slow/fast drag, limits; rotate iPad and resize dock; collapse both windows; restore width on restart.
- [ ] Blur on flat opaque colors (no brown tint); transparent edge; Alpha Lock; UV island seam; Smudge narrow tip and direction, wet pickup and release; quick short strokes; undo/redo.
- [ ] All Brush Studio modules and preset exports, maximum bristles, missing second alpha, pressure zero, speed, tilt; compare legacy brushes.
- [ ] Filter sliders live on model, one undo each; nested effects on fill masks; disabled/reordered effects; missing maps; fill transforms and clipping; remove library resource after saving project.
- [ ] Line/gradient/selection/stencil in 2D and 3D, inversion/clear, fill selection, UV wrap and cancellation. Confirm CPU limitations are clearly communicated.
- [ ] Performance 512/1024, many layers/filters and 12+ sequential dabs, memory and frame timings.

## v0.10 device QA
- [ ] GPU and CPU startup; UV and Camera brush on mirrored U/V shifted overlap; check entire 0–1 texture and 3D UV sampling, seams and fill, filters, masks, export.
- [ ] Open Bake Mode from toolbar or slot, verify same mesh (OBJ/GLB/FBX), bake normal/AO/curvature/light at 512, then Position/ID; confirm copy stays outside bake, ray tracing includes it.
- [ ] Bake Thickness/Bent separately, inspect quality and performance; cancel in-progress bake. Return to Paint, retain paint Undo/Redo, automatic slot transfer and generator updates.
- [ ] Set Paint 512, Bake 1024; resize Paint without degrading maps; import external, replace/remove/stale, open project v3/v4. Check ID nearest and normal axes.
- [ ] Reenter Bake, adjust and apply map, check original raw cache for current session; restart project, inspect saved previews; check memory and fallback behavior.
- [ ] Layers/Mesh Maps tabs, row blend and opacity, narrow dock, all rollouts, rotate iPad, texture resolution header.

## v0.10.1 device checks
- [ ] Bake left dock resize width/height, selection vs checkbox, both pane scrolling, shared top view modes, camera state after return, one-finger and two-finger gestures.
- [ ] Tap all horizontal sliders at extreme positions (no jump), drag slowly/quickly, two-finger undo/three-finger redo, heavy postprocess preview and final export; change bake ray parameters (rebake only on explicit action).
- [ ] Re-bake user's model with default settings, then no denoise/blur and padding 0/8/16. Compare sharp edges, smooth seam, shifted overlap, CPU/GPU, 512/1024. Inspect raw vs adjusted; if dots remain without processing, investigate ray sampling rather than suppressing real curvature.

## v0.10.2 device checks
- [ ] Switch Paint/Bake 10 times with project loaded; maps, camera and paint history remain. Open Bake on cold start and after long session. Safe CPU and Reload room, cancel then retry. 512² bake, 1024² separately. Verify 2D/3D/Split; no painting in Bake.
- [ ] AO occluded/exposed, Curvature neutral/edges/cavities/both, generators inside black and white masks, absent/stale input, 0 intensity, blur coverage, replace map.
- [ ] Levels after another effect; real histogram changes, markers no jump, RGB channels and Alpha, Undo, save/reopen old and new projects.

## v0.10.4 mask QA
- [ ] Fill red layer above blue base, Add Black Mask (only blue), Fill white (red), value 128 (half). Repeat GPU/CPU, paint layer and folder, inverted mask, 0 intensity, disabled mask.
- [ ] Paint white then black, eraser, gray, color brush cache, Fill whole/polygon/island; Undo/Redo. Confirm child generator creates gray in black mask, modes Multiply/Normal/Add/Subtract, missing maps, Levels grayscale and histogram. Preview final mask; export actual albedo.
- [ ] Save/reload old and new v4 project; compare 512/1024, performance during mask strokes and filters.
