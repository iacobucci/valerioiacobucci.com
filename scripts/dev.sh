#!/usr/bin/env bash
set -u

SSH_TARGET="${DB_SSH_TARGET:-valerio@valerioiacobucci.com}"
LOCAL_PORT="${DB_LOCAL_PORT:-15432}"
REMOTE_HOST="${DB_REMOTE_HOST:-127.0.0.1}"
REMOTE_PORT="${DB_REMOTE_PORT:-5432}"

SSH_PID=""

is_port_open() {
	node -e "const net = require('net'); const s = net.connect(${LOCAL_PORT}, '127.0.0.1', () => { s.end(); process.exit(0); }); s.on('error', () => process.exit(1));" 2>/dev/null
}

cleanup() {
	if [ -n "$SSH_PID" ] && kill -0 "$SSH_PID" 2>/dev/null; then
		echo "[dev] Closing SSH DB bridge (PID $SSH_PID)..."
		kill "$SSH_PID" 2>/dev/null || true
		wait "$SSH_PID" 2>/dev/null || true
	fi
}

trap cleanup EXIT INT TERM

if is_port_open; then
	echo "[dev] Reusing existing DB bridge on 127.0.0.1:${LOCAL_PORT}"
	export DB_HOST=127.0.0.1
	export DB_PORT="$LOCAL_PORT"
else
	echo "[dev] Starting SSH DB bridge: 127.0.0.1:${LOCAL_PORT} -> ${SSH_TARGET} (${REMOTE_HOST}:${REMOTE_PORT})"
	ssh -N \
		-o ExitOnForwardFailure=yes \
		-o ServerAliveInterval=30 \
		-o ServerAliveCountMax=3 \
		-L "${LOCAL_PORT}:${REMOTE_HOST}:${REMOTE_PORT}" \
		"${SSH_TARGET}" &
	SSH_PID=$!

	READY=0
	for _ in $(seq 1 50); do
		if ! kill -0 "$SSH_PID" 2>/dev/null; then
			break
		fi
		if is_port_open; then
			READY=1
			break
		fi
		sleep 0.1
	done

	if [ "$READY" -eq 1 ]; then
		echo "[dev] SSH DB bridge ready on 127.0.0.1:${LOCAL_PORT}"
		export DB_HOST=127.0.0.1
		export DB_PORT="$LOCAL_PORT"
	else
		echo "[dev] Warning: SSH DB bridge failed to start; falling back to .env DB settings."
		SSH_PID=""
	fi
fi

./node_modules/.bin/next dev -p 8080
