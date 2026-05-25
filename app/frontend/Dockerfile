FROM oven/bun:1.3.9

# Set working directory
WORKDIR /frontend

EXPOSE 3001

COPY ./frontend/package.json .

RUN bun install

COPY ./frontend .

RUN chown -R bun:bun /frontend
USER bun

ENV NODE_ENV=production
CMD ["bun", "run", "dev"]
