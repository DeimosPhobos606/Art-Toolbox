# Hand Paint GPU Lab 2.0 alpha 1
Experimental mode within Hand Paint PWA (`gpu.html`). Switch from Classic with the GPU Lab button, return with Classic. Both modes share the install scope, not the active project. Save Classic work before switching; GPU exports PNG only. The same pinned Three.js r160.1 CDN is used.
## Architecture
CPU: pointer handling, UV ray intersection, dab positions, camera and layer metadata. GPU: instanced brush dabs into persistent masks, Camera projection with cached stroke depth texture, paint blending, GPU render targets for layers, GPU compositor, contrast/saturation/blur filters, procedural noise generator, 3D and 2D display. No GPU-to-CPU pixel transfer during painting, composition or undo. PNG export explicitly calls readRenderTargetPixels. GPU history holds prior paint targets, swaps on undo/redo, capped at 12 and 24 MiB raw RGBA8; not a total VRAM cap. Up to 8 paint/16 total layers. 512/1024 textures. Full-res pass throughout, no Instant Preview. GPU timers asynchronous and optional; CPU submission time is not true GPU time.
## Scope
Demo sphere, static OBJ with UV in 0–1 (20 MiB, 100k triangles max), unlit, 3D/2D/split, round brush and eraser, basic procedural tip grain, pressure size, custom sliders, Normal/Multiply/Screen, color fills, filters, noise and PNG export. No .hpaint import/save, no brush library, folders, polygon fill, Smudge/Blur brush, alpha import, separate PWA installation or project compatibility promise. UV stamping does not yet mask neighboring UV islands; Camera uses depth visibility, UV overlaps share pixels; no tiled UV. No baked-map generator yet. No device performance claims.
## QA
1. Open on iPad and desktop; check 512/1024, UV/Camera and 2D/split.
2. Compare rapid short/long strokes, Pencil taper, eraser, orbit/zoom and UI sliders.
3. In Debug check pixel readbacks stays 0 during all drawing, layer effects and undo/redo; export increments once. Record active fps, CPU frame ms, GPU timer if supported, visible latency.
4. Add 4 paint layers, 2 fills, Contrast, Saturation, Blur, Noise; change opacity and amount, reorder, visibility. Verify correct recomposition and stable readback count.
5. Undo/redo a dozen strokes, exceed cap, new stroke invalidates redo. Paint layer deletion clears history. Resolution change resets work only after confirmation.
6. Camera: paint front side, rotate, check back side, test UV seams. OBJ outside 0–1 should reject. Test PNG export and alpha.
7. If Safari context lost, reload; lab work temporary. No migration until measured on iPad.

Alpha 2 fixes indexed UV validation: unreferenced vertices may extend outside 0–1 (as at the demo sphere poles); all referenced UVs must still be finite and inside the supported tile. Browser/device rendering remains unverified.
