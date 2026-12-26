# The one set of tools for backup, ledger and restore: the same in GitHub Actions, in the drill and on the
# machine that restores. pg_dump and psql must be at least the server's major version (17).
#   docker build -t mahol-backup scripts/backup
#
# Everything is pinned: the base image by digest (Dependabot), age and rclone by version and the checksum of the
# official release (by hand: take the new version's sha256 from GitHub's release / downloads.rclone.org
# SHA256SUMS). Heartbeats use BusyBox's wget, which is part of the base image, so nothing is installed with apk.
FROM postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325
ADD --checksum=sha256:63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd \
  https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-linux-amd64.tar.gz /tmp/age.tar.gz
ADD --checksum=sha256:76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31 \
  https://downloads.rclone.org/v1.76.1/rclone-v1.76.1-linux-amd64.zip /tmp/rclone.zip
RUN tar -xzf /tmp/age.tar.gz -C /tmp && install -m 755 /tmp/age/age /tmp/age/age-keygen /usr/local/bin/ \
  && unzip -q -j /tmp/rclone.zip '*/rclone' -d /usr/local/bin && chmod 755 /usr/local/bin/rclone \
  && rm -rf /tmp/age /tmp/age.tar.gz /tmp/rclone.zip && touch /etc/rclone.conf
# rclone is configured by environment variables alone (RCLONE_CONFIG_R2_*).
ENV RCLONE_CONFIG=/etc/rclone.conf
# supabase-ca.crt: Supabase's root certificates (2021 and 2025), from github.com/supabase/cli,
# apps/cli/src/command-internal/supabase-ca-templates.
COPY *.sh supabase-ca.crt /opt/backup/
ENTRYPOINT ["sh"]
