-- Durable references between each app platform package and its D1 file record.
-- ON DELETE RESTRICT is the database-level guard against removing an in-use package.
CREATE TABLE IF NOT EXISTS lunar_app_package_files (
  app_id TEXT NOT NULL REFERENCES lunar_apps_v2(id) ON DELETE RESTRICT,
  file_id TEXT NOT NULL REFERENCES lunar_files(id) ON DELETE RESTRICT,
  platform TEXT NOT NULL CHECK (platform IN ('windows', 'rpm')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (app_id, platform),
  UNIQUE (file_id)
);

-- Backfill new-style manifests already deployed before this migration.
INSERT OR IGNORE INTO lunar_app_package_files (app_id, file_id, platform)
SELECT a.id, json_extract(a.manifest_json, '$.packages.windows.fileId'), 'windows'
FROM lunar_apps_v2 AS a
JOIN lunar_files AS f ON f.id = json_extract(a.manifest_json, '$.packages.windows.fileId')
WHERE json_type(a.manifest_json, '$.packages.windows.fileId') = 'text'
  AND f.file_kind = 'package'
  AND f.platform = 'windows';

INSERT OR IGNORE INTO lunar_app_package_files (app_id, file_id, platform)
SELECT a.id, json_extract(a.manifest_json, '$.packages.rpm.fileId'), 'rpm'
FROM lunar_apps_v2 AS a
JOIN lunar_files AS f ON f.id = json_extract(a.manifest_json, '$.packages.rpm.fileId')
WHERE json_type(a.manifest_json, '$.packages.rpm.fileId') = 'text'
  AND f.file_kind = 'package'
  AND f.platform = 'rpm';
