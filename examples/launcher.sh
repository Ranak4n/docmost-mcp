#!/bin/sh
# Starts the MCP server reading the password from a file (mode 600) instead of
# putting it in the MCP client configuration.
# Required variables: DOCMOST_API_URL, DOCMOST_EMAIL, DOCMOST_PASSWORD_FILE
set -eu
: "${DOCMOST_API_URL:?DOCMOST_API_URL is required}"
: "${DOCMOST_EMAIL:?DOCMOST_EMAIL is required}"
: "${DOCMOST_PASSWORD_FILE:?DOCMOST_PASSWORD_FILE is required}"
DOCMOST_PASSWORD="$(cat "$DOCMOST_PASSWORD_FILE")"
export DOCMOST_API_URL DOCMOST_EMAIL DOCMOST_PASSWORD
exec node "$(dirname "$0")/../build/index.js"
