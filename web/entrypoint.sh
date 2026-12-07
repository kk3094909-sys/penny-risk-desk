#!/bin/sh
set -eu
export PENNY_API="${PENNY_API:-}"
export PORT="${PORT:-80}"
export PENNY_UPSTREAM="${PENNY_UPSTREAM:-}"

envsubst '${PENNY_API}' < /config.js.template > /usr/share/nginx/html/config.js

if [ -n "$PENNY_UPSTREAM" ]; then
  PROXY_BLOCK="    location /api/ {
        proxy_pass ${PENNY_UPSTREAM};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    }"
else
  PROXY_BLOCK=""
fi

cat > /etc/nginx/conf.d/default.conf <<EOF
server {
    listen ${PORT};
    server_name _;
    root /usr/share/nginx/html;
    gzip on;
    gzip_vary on;
    gzip_min_length 256;
    gzip_comp_level 6;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;

${PROXY_BLOCK}

    location = /config.js {
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }

    location = /index.html {
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }

    location ~* \.(css|js|json)$ {
        add_header Cache-Control "public, max-age=300, stale-while-revalidate=3600";
    }

    location / {
        add_header Cache-Control "no-cache, no-store, must-revalidate";
        try_files \$uri \$uri/ /index.html;
    }
}
EOF

exec nginx -g 'daemon off;'
