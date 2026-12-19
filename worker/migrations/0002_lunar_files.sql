-- Central registry for GitHub-hosted application packages and media.
-- GitHub remains the binary store; D1 stores metadata and reconciliation state only.
CREATE TABLE IF NOT EXISTS lunar_files (
  id TEXT PRIMARY KEY,
  github_repository TEXT NOT NULL,
  release_tag TEXT NOT NULL,
  github_asset_id INTEGER NOT NULL,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  file_kind TEXT NOT NULL CHECK (file_kind IN ('package', 'image')),
  platform TEXT CHECK (platform IN ('windows', 'rpm') OR platform IS NULL),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256 TEXT,
  app_id TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'reconciliation', 'deleting', 'orphaned')),
  download_count INTEGER NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  last_downloaded_at TEXT,
  reconciliation_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (github_repository, github_asset_id),
  CHECK (sha256 IS NULL OR length(sha256) = 64),
  CHECK (
    (file_kind = 'package' AND platform IS NOT NULL AND sha256 IS NOT NULL)
    OR file_kind = 'image'
  )
);

CREATE INDEX IF NOT EXISTS idx_lunar_files_status_created
  ON lunar_files(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_lunar_files_app_platform
  ON lunar_files(app_id, platform);

CREATE INDEX IF NOT EXISTS idx_lunar_files_release
  ON lunar_files(github_repository, release_tag);

CREATE INDEX IF NOT EXISTS idx_lunar_files_downloads
  ON lunar_files(download_count DESC);
