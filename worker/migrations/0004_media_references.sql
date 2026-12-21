-- Durable app-to-media references for uploaded icons, banners, covers and screenshots.
CREATE TABLE IF NOT EXISTS lunar_app_media_files (
  app_id TEXT NOT NULL REFERENCES lunar_apps_v2(id) ON DELETE RESTRICT,
  file_id TEXT NOT NULL REFERENCES lunar_files(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (app_id, file_id)
);

-- Backfill Worker /media URLs and legacy GitHub release URLs from existing manifests.
INSERT OR IGNORE INTO lunar_app_media_files (app_id, file_id)
SELECT a.id, f.id
FROM lunar_apps_v2 AS a
JOIN lunar_files AS f
  ON f.file_kind='image'
 AND f.status='active'
 AND (
   instr(json_extract(a.manifest_json, '$.graphics.icon'), '/media/' || f.release_tag || '/' || f.file_name) > 0
   OR instr(json_extract(a.manifest_json, '$.graphics.banner'), '/media/' || f.release_tag || '/' || f.file_name) > 0
   OR instr(json_extract(a.manifest_json, '$.graphics.cover'), '/media/' || f.release_tag || '/' || f.file_name) > 0
   OR instr(json_extract(a.manifest_json, '$.graphics.icon'), '/releases/download/' || f.release_tag || '/' || f.file_name) > 0
   OR instr(json_extract(a.manifest_json, '$.graphics.banner'), '/releases/download/' || f.release_tag || '/' || f.file_name) > 0
   OR instr(json_extract(a.manifest_json, '$.graphics.cover'), '/releases/download/' || f.release_tag || '/' || f.file_name) > 0
   OR EXISTS (
     SELECT 1 FROM json_each(a.manifest_json, '$.graphics.screenshots') AS screenshot
     WHERE instr(screenshot.value, '/media/' || f.release_tag || '/' || f.file_name) > 0
        OR instr(screenshot.value, '/releases/download/' || f.release_tag || '/' || f.file_name) > 0
   )
)
WHERE f.github_repository IN ('mazrouiradhwen12-art/lunar-apps', 'mazrouiradhwen12-art/lunar-apps-staging');
