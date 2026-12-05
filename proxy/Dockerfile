FROM node:20-alpine

# yt-dlp a besoin de python3 ; ffmpeg n'est pas nécessaire pour un flux audio unique.
RUN apk add --no-cache python3 py3-pip ffmpeg \
 && pip install --no-cache-dir --break-system-packages -U yt-dlp

WORKDIR /app
COPY lib.mjs server.mjs ./

ENV PORT=8787 HOST=0.0.0.0
EXPOSE 8787
CMD ["node", "server.mjs"]
