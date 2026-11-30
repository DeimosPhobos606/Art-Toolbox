# Hand Paint for iPad 0.6 alpha

Standalone application: https://deimosphobos606.github.io/Art-Toolbox/hand-paint/

[Development roadmap and pending QA](ROADMAP.md).

Independent of Art Toolbox; own manifest and service worker. Install from the direct URL, not the old tools path. Settings shows browser/standalone mode.

# Hand Paint for iPad 0.3 alpha
Technical prototype for 512/1024 Base Color painting. Open index.html in Safari or use Toolbox. Internet required for initial Three.js CDN imports. Service worker only scopes this standalone tool; cached offline availability is not guaranteed.
- Apple Pencil draws; finger rotates 3D or pans UV; two fingers pan/pinch; two/three finger tap undo/redo. Mouse left draws, right/Alt drags to navigate.
- 3D/2D/split views share one texture and UV set. Import static OBJ, GLB, FBX with UVs; no Draco, skinning, UDIM or external texture dependencies supported. Imported materials intentionally replaced. Demo sphere included.
- 50 layers max, 30+ at 1K prompts memory warning. Full-frame stroke snapshots: 12 actions maximum and 48 MiB history budget (about 6 strokes at 1K). Layer edits are not in history.
- Canvas2D stamps, CPU compositing and CanvasTexture upload; not a GPU brush engine. Raycast UV painting, no seamless surface projection, overlapping UVs share pixels, high-poly models may be slow. Unlit only. PNG export; no project persistence or shared Art Toolbox asset library integration yet. Reload loses work. Changing 512/1024 resamples all layers and keeps their settings, selection and stroke history; history snapshots are resampled when applied. Downsampling loses fine detail; upsampling does not restore it. No project persistence.
- Test on iPad: import each format, draw with pressure, erase, switch view, test touch gestures and palm contact, test 1/10/20/50 layers at both resolutions, rapid strokes and UV seams, export PNG and check transparency. Actual Safari/iPad performance not yet measured.

- v0.2: unrestricted native file picker (file extension validated on load); centroid-based two-finger pan/pinch; global selection suppression; wrapping tablet controls; Low/Medium/High viewport quality (no AA / AA / AA + up to 2x pixel ratio). Medium is default, and quality is stored locally. FBX parser compatibility and performance still need physical iPad testing.

- v0.3 experimental GPU brush: screen-space swept segments rasterized into UVs with a depth visibility pass; CPU readback/composition/history still present. Shared/overlapping UVs remain shared. Legacy CPU diagnostic fallback in Settings. HSV picker, side controls, floating layers, Lit/Unlit and wire toggles. OBJ retains source face edges; other formats suppress coplanar triangle diagonals heuristically, not exact topology recovery. PWA explicit scope and start URL. Physical iPad and GPU shader execution not yet verified.

- v0.4.1: CPU default, experimental GPU opt-in; opacity applied once to a separate stroke coverage mask, then composited over the pre-stroke layer. Soft coverage can still accumulate within the mask, but final stroke opacity cannot exceed the selected value. HSV sliders; compact viewport buttons. PWA identity and URL unchanged.

- v0.4.2: CPU brush batches pointer samples per animation frame, caches stamps, defers history readback to stroke end, updates only dirty layer regions, and clips 3D dabs to connected UV island coverage. Integer-offset UVs repeat the same texture (not UDIM), including negative coordinates. GPU projection supports periodic UV triangles. UV overlaps sharing texels necessarily share paint. CPU visibility is based on raycast center, not exact per-pixel screen visibility; complex seams/occlusion and physical iPad performance need verification.

- v0.5: local .hpaint files, configurable save reminders, initial nested layers/blends and CPU brush presets. See ROADMAP for limitations; no browser project storage.

- v0.5.1: Brush Studio with live sample and drawing pad, real CPU stamp dynamics, deterministic replay, pressure, tip preview and categorized controls. Distance-accumulated spacing shared between preview and CPU painting. Preview is 2D; model UV distortion and visibility are not represented. GPU remains experimental. Physical iPad QA pending.

- v0.5.2: left tools, right context controls; eyedropper reads composite Base Color, fill full layer / face / UV island, undo, alpha lock. OBJ source polygons retained where geometry/UV keys match; FBX/GLB polygon fill uses triangles. UV overlap shares texels; 2D overlap uses first matching face. Global custom brush library in separate IndexedDB, per-brush alpha, generated stroke thumbnails, export/import .hbrush and .hbrushset. New project files omit brush library/alpha; legacy optional migration. Selection/masks, clone, dodge/burn excluded. Blur/smudge deferred. Physical QA pending.

- v0.6: binary texel-center fill mask, logical demo sphere polygons, existing OBJ source face mapping. FBX/GLB fallback triangles. Pointer drag handles with root/folder drop, UI scale 70–150%. UV and Camera projection (WebGL2 projected screen stamp canvas with depth test, full CPU readback), optional half-resolution Camera preview finalized at full resolution, UV-only Smudge/Blur (active layer, experimental local patch, max radius 128 px), repeating per-tip Grain PNG/scale/rotation/invert/strength, global palettes and quick menu. Grain stored per brush; .hbrushset reader accepts old files. No project library storage. Device QA pending; no guarantee of speed, cross-seam effects, or full FBX/GLB polygon reconstruction. Effect source and destination use the same UV-island clip in 3D.

## 0.6.1 — Performance & Stability
- Camera and UV input queued with an 8 ms per-frame processing budget and full drain on release; projection rate adaptive and limited; screen and up to two projection buffers reused; CPU mask writes and pixel history limited to affected rectangles. Full GPU readback still synchronous; no GPU-only compositor. Instant Preview reset to off by default, opt-in. Zero Pencil pressure preserved, 5% diameter floor and unified release handling. Debug Mode shows active redraw FPS and last CPU/GPU/readback/composition/history timings.
- Undo limit 5/12/25/50/100 globally saved, 48 MiB estimated pixel-data budget across undo/redo, detached structural layer buffers counted; not a cap on total app memory. Isolated group cache invalidation; hidden layer panel updates deferred, single thumbnail on paint. Studio slider preview throttled and downsampled temporarily.
- Layer drag top/bottom root targets, folder center drop, drag ghost, open folder on successful drop. Browser zoom prevention via viewport, touch-action and gesture events; application gestures retained; actual Safari behavior needs QA.

## 0.6.2 — integrated experimental GPU mode
Classic toolbar GPU Lab button opens `gpu.html` within the same PWA scope; Classic returns to the main page. Navigation frees the old rendering session; unsaved Classic work prompts before leaving, GPU work prompts before returning. No live project conversion yet. GPU Lab moved into `hand-paint/`, old lab URL redirects. Indexed UV validation only checks referenced vertices, allowing Three.js demo sphere pole offsets in unused vertices. Used tiled UVs still rejected. No change to the stable CPU/GPU hybrid painting engine beyond the navigation entry and version.

## v0.7 — unified CPU / GPU backend
One interface, one live project, toolbar CPU/GPU toggle and Settings Texture Engine. Classic CPU and existing hybrid projection preserved. GPU backend keeps paint textures, group composition, all blend modes and undo snapshots resident on GPU. Existing brush/alpha/Grain/UV island mask generation is CPU Canvas2D uploaded to GPU (no per-stroke readback); Camera projection is GPU. Fill uses raster mask upload. Smudge/Blur use Classic CPU fallback with explicit layer readback at start if stale, then upload. Eyedropper, PNG export, .hpaint save, duplicate/merge, manual thumbnail refresh and backend switching may read GPU pixels. GPU thumbnails may be stale until manual refresh. GPU mode uses the same project and layers; switching clears history after confirmation; opening/resizing/quality changes rebuild GPU resources. No separate installation; classic default on startup. GPU alpha cap 12 paint layers, existing 48 MiB history budget; group scratch memory grows with isolated nesting. Filters/generators from lab not yet integrated into project format. Device/GLSL tests pending.

GPU alpha also limits isolated group nesting to 6; last CPU checkpoint remains in canvases until explicit synchronization. Context loss blocks GPU read/write and project saving instead of silently replacing textures with empty data. Legacy GPU Lab entry redirects to main UI; prototype source retained in repository as research reference.

GPU activation runs a small non-destructive shader preflight on a transparent test mask; if initialization fails, Classic remains active. GPU backend is opt-in on each launch. Full GPU stamp rasterization and GPU-native Smudge/Blur remain future work; no per-frame pixel readback for normal painting.

## 0.8 — Engine Overhaul
See [ENGINE-08.md](ENGINE-08.md) for scope, limitations and QA. Classic CPU remains available, GPU defaults for fresh launch. Projects with effects use format v2; legacy v1 supported.

## v0.9 — Artistic Update
See [ENGINE-09.md](ENGINE-09.md) for scope, limitations and testing. Same app and URL.

## v0.10 — Bake & Paint Integration
See [ENGINE-10.md](ENGINE-10.md) for mode switching, centralized slots, map formats and QA.

## v0.10.1 — Bake workspace
See [ENGINE-10-1.md](ENGINE-10-1.md) for UI and hard-edge changes.

## v0.10.2 — Stability & Generators
See [ENGINE-10-2.md](ENGINE-10-2.md).

## v0.10.4 — Scalar masks
See [ENGINE-10-4.md](ENGINE-10-4.md).
