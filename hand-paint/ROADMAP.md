# Hand Paint — development roadmap

Status: planned, not implemented. Current application: v0.4.2.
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
