# The one set of tools for backup, ledger and restore: the same in GitHub Actions, in the drill and on the
# machine that restores. pg_dump and psql must be at least the server's major version (17).
#   docker build -t mahol-backup scripts/backup
FROM postgres:17-alpine
RUN apk add --no-cache age rclone curl && touch /etc/rclone.conf
# rclone is configured by environment variables alone (RCLONE_CONFIG_R2_*).
ENV RCLONE_CONFIG=/etc/rclone.conf
COPY *.sh /opt/backup/
ENTRYPOINT ["sh"]
