#!/usr/bin/env bash
# PostToolUse (Edit|Write): Prettier sui soli file che `npm run lint` controlla con Prettier.
# Il resto di web/src non segue Prettier: formattarlo produrrebbe diff enormi.
file=$(jq -r '.tool_input.file_path // empty')
case $file in
  */web/e2e/*.ts | */web/playwright.config.ts) ;;
  *) exit 0 ;;
esac
cd "${CLAUDE_PROJECT_DIR:-.}/web" && [ -x node_modules/.bin/prettier ] || exit 0
node_modules/.bin/prettier --log-level warn --write "$file"
