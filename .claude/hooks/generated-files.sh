#!/usr/bin/env bash
# PreToolUse (Edit|Write): i file generati non si modificano a mano; dice quale comando li rigenera.
file=$(jq -r '.tool_input.file_path // empty')
case $file in
  */docs/openapi.json) how='UPDATE_OPENAPI=1 dotnet test --filter OpenApiContractTests' ;;
  */docs/split-vectors.json | */docs/currency-vectors.json) how='UPDATE_VECTORS=1 dotnet test --filter SplitVectorsTests' ;;
  */web/src/app/api/schema.d.ts) how='(cd web && npm run generate:api)' ;;
  */web/src/locale/messages.json) how='(cd web && npm run extract-i18n)' ;;
  */Data/Migrations/*.Designer.cs | */Data/Migrations/*ModelSnapshot.cs) how='dotnet ef migrations add / remove (skill nuova-migrazione)' ;;
  */packages.lock.json) how='dotnet restore, dopo aver cambiato il .csproj' ;;
  */web/package-lock.json) how='(cd web && npm install)' ;;
  *) exit 0 ;;
esac
echo "File generato, non modificarlo a mano. Per aggiornarlo: $how" >&2
exit 2
