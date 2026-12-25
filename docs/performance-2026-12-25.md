# Performance fix 2026-12-25
Causes: all 19 portal tabs eagerly bundled; backdrop scene re-rendered whole portal every 2s; getWorkspace ~30 sequential Neon queries; 36 holiday particles+28 garland.
Fixes: React.lazy tabs (Dashboard eager), backdrop 8s/12s + skip hidden, parallel Promise.all query batches, particles 14/garland 16.
Verify live after deploy: login, tab timings, repeat.
