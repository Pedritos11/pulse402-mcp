# Minimal image used by Glama.ai for hosted inspection and by anyone who prefers Docker.
FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY bin ./bin
COPY src ./src
COPY LICENSE README.md ./

ENV NODE_ENV=production
# Payment key is optional. Without it, paid tools return the live x402 price quote.
# Pass it at runtime only, e.g. docker run -i --rm -e PULSE402_PRIVATE_KEY pulse402-mcp
ENV PULSE402_BASE_URL=https://api.pulse402.com
ENV PULSE402_MAX_USD_PER_CALL=0.05

USER node
ENTRYPOINT ["node", "bin/pulse402-mcp.js"]
