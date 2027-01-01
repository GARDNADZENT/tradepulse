FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /opt/tradepulse-worker

COPY worker/cloud-trader-v2/package.json ./package.json
COPY worker/cloud-trader-v2/worker.js ./worker.js

USER node
CMD ["node", "worker.js"]
