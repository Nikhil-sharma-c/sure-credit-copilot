#!/bin/sh
set -e

export PORT="${PORT:-8080}"
mkdir -p /run/nginx /var/log/nginx

envsubst '${PORT}' < /etc/nginx/sure.conf.template > /etc/nginx/conf.d/default.conf

exec supervisord -c /etc/supervisor/conf.d/sure.conf -n
