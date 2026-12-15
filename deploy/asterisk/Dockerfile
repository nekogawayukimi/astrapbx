# Asterisk 24 LTS compilé depuis les sources officielles, avec PJSIP, PostgreSQL (temps réel, CDR, CEL) et les sons français.
ARG DEBIAN=trixie
FROM debian:${DEBIAN}-slim AS build
ARG ASTERISK_VERSION=24-current
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      build-essential ca-certificates curl pkg-config autoconf automake libtool bzip2 patch python3 xmlstarlet \
      libedit-dev libjansson-dev libxml2-dev uuid-dev libsqlite3-dev libssl-dev libsrtp2-dev libpq-dev \
      libcurl4-openssl-dev libspeex-dev libspeexdsp-dev libogg-dev libvorbis-dev libopus-dev libopusfile-dev libgsm1-dev libsndfile1-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /usr/src
RUN curl -fsSL "https://downloads.asterisk.org/pub/telephony/asterisk/asterisk-${ASTERISK_VERSION}.tar.gz" -o asterisk.tar.gz \
    && mkdir asterisk && tar -xzf asterisk.tar.gz -C asterisk --strip-components=1
WORKDIR /usr/src/asterisk
RUN ./configure --with-pjproject-bundled --with-jansson-bundled=no --libdir=/usr/lib >/dev/null \
    && make menuselect.makeopts \
    && menuselect/menuselect --disable BUILD_NATIVE \
         --enable res_config_pgsql --enable cdr_pgsql --enable cel_pgsql \
         --disable chan_sip --disable chan_iax2 --disable chan_mgcp --disable chan_skinny --disable chan_unistim \
         --enable CORE-SOUNDS-FR-WAV --enable CORE-SOUNDS-FR-G722 --enable CORE-SOUNDS-FR-SLN16 \
         --enable EXTRA-SOUNDS-FR-WAV --enable EXTRA-SOUNDS-FR-G722 --enable MOH-OPSOUND-WAV --enable MOH-OPSOUND-G722 \
         --disable CORE-SOUNDS-EN-GSM menuselect.makeopts \
    && make -j"$(nproc)" >/dev/null && make install DESTDIR=/out >/dev/null && make samples DESTDIR=/out >/dev/null

FROM debian:${DEBIAN}-slim
ARG ASTERISK_UID=1000
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates gettext-base libedit2 libjansson4 libxml2 libuuid1 libsqlite3-0 libssl3t64 libsrtp2-1 libpq5 libcurl4t64 \
      libspeex1 libspeexdsp1 libogg0 libvorbis0a libvorbisfile3 libopus0 libopusfile0 libgsm1 libsndfile1 \
      ffmpeg msmtp-mta tzdata procps \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g ${ASTERISK_UID} asterisk && useradd -u ${ASTERISK_UID} -g asterisk -d /var/lib/asterisk -s /usr/sbin/nologin asterisk
COPY --from=build /out/ /
# Les fichiers d'exemple sont gardés à part ; seuls nos fichiers principaux sont actifs
RUN mkdir -p /usr/share/asterisk/samples && mv /etc/asterisk/* /usr/share/asterisk/samples/ \
    && mkdir -p /var/lib/asterisk/astdb-data /etc/asterisk/astrapbx /etc/asterisk/keys /var/lib/asterisk/sounds/astrapbx /var/lib/asterisk/moh/astrapbx /var/spool/asterisk/monitor /var/log/asterisk /var/run/asterisk
COPY etc/ /usr/share/astrapbx/etc-templates/
COPY entrypoint.sh /usr/local/bin/astrapbx-asterisk-entrypoint
RUN chmod 755 /usr/local/bin/astrapbx-asterisk-entrypoint
ENV TZ=Europe/Paris
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD asterisk -rx "core show uptime" >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/astrapbx-asterisk-entrypoint"]
CMD ["asterisk", "-f", "-U", "asterisk", "-G", "asterisk"]
