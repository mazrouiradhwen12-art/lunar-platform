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
   json_extract(a.manifest_json, '$.graphics.icon') LIKE '%/media/' || f.release_tag || '/' || f.file_name
   OR json_extract(a.manifest_json, '$.graphics.banner') LIKE '%/media/' || f.release_tag || '/' || f.file_name
   OR json_extract(a.manifest_json, '$.graphics.cover') LIKE '%/media/' || f.release_tag || '/' || f.file_name
   OR json_extract(a.manifest_json, '$.graphics.icon') LIKE '%/releases/download/' || f.release_tag || '/' || f.file_name
   OR json_extract(a.manifest_json, '$.graphics.banner') LIKE '%/releases/download/' || f.release_tag || '/' || f.file_name
   OR json_extract(a.manifest_json, '$.graphics.cover') LIKE '%/releases/download/' || f.release_tag || '/' || f.file_name
   OR EXISTS (
     SELECT 1 FROM json_each(a.manifest_json, '$.graphics.screenshots') AS screenshot
     WHERE screenshot.value LIKE '%/media/' || f.release_tag || '/' || f.file_name
        OR screenshot.value LIKE '%/releases/download/' || f.release_tag || '/' || f.file_name
   )
)
WHERE f.github_repository IN ('mazrouiradhwen12-art/lunar-apps', 'mazrouiradhwen12-art/lunar-apps-staging');
