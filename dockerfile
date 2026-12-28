FROM alpine:3.21 AS ffmpeg-builder
ARG FFMPEG_VERSION=7.1.1
RUN apk add --no-cache \
        build-base \
        curl \
        lame-dev \
        nasm \
        pkgconfig \
        tar \
        xz \
        zlib-dev && \
    curl -fsSL "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" -o /tmp/ffmpeg.tar.xz && \
    tar -xJf /tmp/ffmpeg.tar.xz -C /tmp && \
    cd "/tmp/ffmpeg-${FFMPEG_VERSION}" && \
    ./configure \
        --prefix=/usr/local \
        --disable-everything \
        --disable-debug \
        --disable-doc \
        --disable-ffplay \
        --disable-ffprobe \
        --disable-network \
        --disable-autodetect \
        --disable-avdevice \
        --disable-postproc \
        --enable-small \
        --enable-pthreads \
        --enable-zlib \
        --enable-swscale \
        --enable-swresample \
        --enable-avfilter \
        --enable-libmp3lame \
        --enable-protocol=file,pipe \
        --enable-filter=aformat,aresample,anull,abuffer,abuffersink,scale,format,null,buffer,buffersink \
        --enable-encoder=libmp3lame,mjpeg \
        --enable-decoder=aac,aac_latm,ac3,eac3,alac,ape,flac,mp1,mp2,mp3,mp3float,opus,vorbis,wmav1,wmav2,wmalossless,wmapro,wavpack,tta,dsd_lsbf,dsd_msbf,dsd_lsbf_planar,dsd_msbf_planar,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_u8,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be,pcm_alaw,pcm_mulaw,mjpeg,png,webp,gif \
        --enable-demuxer=mov,matroska,flac,wav,aiff,ape,mp3,ogg,aac,asf,flv,avi,mpegts,wv,tta,dsf,dff,image2,mjpeg,jpeg_pipe,png_pipe,webp_pipe,gif \
        --enable-muxer=mp3,mp4,ipod,mov,flac,ogg,opus,adts,wav,matroska,image2,mjpeg \
        --enable-parser=aac,aac_latm,ac3,flac,mpegaudio,opus,vorbis,mjpeg,png,webp \
        --enable-bsf=aac_adtstoasc,extract_extradata && \
    make -j"$(nproc)" && \
    make install && \
    strip /usr/local/bin/ffmpeg && \
    rm -rf /tmp/ffmpeg*

FROM node:22-slim AS builder
WORKDIR /usr/app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g pnpm@12 && pnpm i --frozen-lockfile
COPY . .
RUN pnpm run build && pnpm run build-fe

FROM alpine:3.21
WORKDIR /usr/app
ENV NODE_ENV=production
RUN apk add --no-cache nodejs lame-libs ca-certificates && mkdir -p /config /music
COPY --from=ffmpeg-builder /usr/local/bin/ffmpeg /usr/local/bin/ffmpeg
COPY --from=builder /usr/app/dist ./dist
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/health" >/dev/null 2>&1 || exit 1

CMD [ "node", "./dist/app.js" ]
