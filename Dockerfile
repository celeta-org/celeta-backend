FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY src ./src
COPY database ./database

# Diretório privado de currículos (montado como volume)
RUN mkdir -p /app/storage/resumes && chown -R node:node /app/storage
USER node

EXPOSE 3333
CMD ["sh", "-c", "node src/database/migrate.js && node src/server.js"]
