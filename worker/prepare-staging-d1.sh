#!/usr/bin/env bash
set -euo pipefail

# Creates/reuses ONLY the isolated staging D1 database and writes its UUID
# to wrangler.staging.jsonc. It never deploys a Worker or touches production D1.

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

STAGING_CONFIG="wrangler.staging.jsonc"
PRODUCTION_CONFIG="wrangler.jsonc"
STAGING_DB="lunar-staging-db"
WRANGLER=(npx --yes wrangler@4.158.0)

for command in node npx; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "Comando mancante: $command" >&2
    exit 1
  fi
done

if [[ ! -f "$STAGING_CONFIG" || ! -f "$PRODUCTION_CONFIG" ]]; then
  echo "Configurazioni Wrangler mancanti. Esegui lo script dalla cartella worker del repository." >&2
  exit 1
fi

echo "Verifico l'accesso Cloudflare..."
"${WRANGLER[@]}" whoami

CURRENT_ID="$(node --input-type=module - "$STAGING_CONFIG" <<'NODE'
import fs from "node:fs";
const config = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
process.stdout.write(String(config.d1_databases?.[0]?.database_id || ""));
NODE
)"

echo "Cerco il database remoto $STAGING_DB..."
DB_LIST="$("${WRANGLER[@]}" d1 list --json)"
LOOKUP_JSON="$(printf '%s' "$DB_LIST" | node --input-type=module -e '
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const data = JSON.parse(raw);
  const candidates = [data, data.result, data.databases, data.result?.databases];
  const rows = candidates.find(Array.isArray);
  if (!rows) throw new Error("Formato inatteso da wrangler d1 list --json; nessuna modifica eseguita.");
  const found = rows.find(row =>
    String(row.name ?? row.database_name ?? row.databaseName ?? "") === "lunar-staging-db"
  );
  const id = found ? String(found.uuid ?? found.database_id ?? found.databaseId ?? found.id ?? "") : "";
  process.stdout.write(JSON.stringify({ found: Boolean(found), id }));
')"

DB_FOUND="$(node -e 'process.stdout.write(String(JSON.parse(process.argv[1]).found))' "$LOOKUP_JSON")"
DB_ID="$(node -e 'process.stdout.write(String(JSON.parse(process.argv[1]).id))' "$LOOKUP_JSON")"

if [[ "$DB_FOUND" == "true" ]]; then
  if [[ ! "$DB_ID" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; then
    echo "Il database esiste, ma Wrangler non ha restituito un UUID riconoscibile. Nessuna modifica eseguita." >&2
    exit 1
  fi
  echo "Database staging già presente: riutilizzo l'UUID esistente."
else
  if [[ "$CURRENT_ID" != "REPLACE_WITH_ID_FROM_WRANGLER_D1_CREATE" && -n "$CURRENT_ID" ]]; then
    echo "La configurazione contiene già un UUID, ma il database non compare nell'account Cloudflare selezionato." >&2
    echo "Per sicurezza non creo un database duplicato. Controlla l'account Wrangler attivo." >&2
    exit 1
  fi

  echo "Creo il database D1 staging con giurisdizione UE..."
  CREATE_OUTPUT="$("${WRANGLER[@]}" d1 create "$STAGING_DB" --jurisdiction eu 2>&1)" || {
    printf '%s\n' "$CREATE_OUTPUT" >&2
    exit 1
  }
  DB_ID="$(printf '%s' "$CREATE_OUTPUT" | node -e '
    let raw = "";
    for await (const chunk of process.stdin) raw += chunk;
    const named = raw.match(/(?:database_id|uuid)\s*[:=]\s*["'\''\x60]?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/i);
    const all = raw.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/ig) || [];
    process.stdout.write((named?.[1] || all.at(-1) || "").toLowerCase());
  ')"
fi

node --input-type=module - "$STAGING_CONFIG" "$PRODUCTION_CONFIG" "$DB_ID" <<'NODE'
import fs from "node:fs";

const [stagingPath, productionPath, databaseId] = process.argv.slice(2);
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
if (!uuidPattern.test(databaseId || "")) {
  throw new Error("UUID D1 non valido. La configurazione non è stata modificata.");
}

const staging = JSON.parse(fs.readFileSync(stagingPath, "utf8"));
const production = JSON.parse(fs.readFileSync(productionPath, "utf8"));
const binding = staging.d1_databases?.[0];
const productionId = production.d1_databases?.[0]?.database_id;

if (staging.name !== "lunar-staging"
    || staging.vars?.LUNAR_ENV !== "staging"
    || staging.vars?.APPS_REPOSITORY !== "mazrouiradhwen12-art/lunar-apps-staging"
    || binding?.binding !== "DB"
    || binding?.database_name !== "lunar-staging-db") {
  throw new Error("Configurazione staging non corrispondente alle protezioni attese.");
}
if (!productionId || databaseId.toLowerCase() === String(productionId).toLowerCase()) {
  throw new Error("L'ID D1 staging non può essere uguale a quello di produzione.");
}
const existingId = String(binding.database_id || "");
if (existingId && existingId !== "REPLACE_WITH_ID_FROM_WRANGLER_D1_CREATE"
    && existingId.toLowerCase() !== databaseId.toLowerCase()) {
  throw new Error("La configurazione staging contiene già un UUID differente. Nessun overwrite automatico.");
}

binding.database_id = databaseId.toLowerCase();
const temporaryPath = stagingPath + ".tmp";
fs.writeFileSync(temporaryPath, JSON.stringify(staging, null, 2) + "\n");
fs.renameSync(temporaryPath, stagingPath);
console.log("UUID D1 staging salvato in " + stagingPath);
NODE

echo
echo "Preparazione D1 completata."
echo "Prossimo passaggio manuale: npm run db:apply:staging"
echo "Questo script non applica migrazioni, non configura segreti e non esegue deploy."
