# The API + Socket.IO server. Build context: ./server
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY scripts ./scripts
RUN mkdir -p uploads
ENV NODE_ENV=production PORT=5050
EXPOSE 5050
USER node
CMD ["node", "src/index.js"]
