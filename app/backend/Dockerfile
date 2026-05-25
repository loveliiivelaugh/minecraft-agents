FROM oven/bun:1.3.9

# Set working directory
WORKDIR /app

# Copy package.json and yarn.lock/npm package.json to the container
COPY bun.lockb . 
COPY package.json .

# Install dependencies
RUN bun install --frozen-lockfile

# Copy the rest of the application code to the container
COPY . .

RUN chown -R bun:bun /app
USER bun

# Command to run the application
ENV NODE_ENV=production
CMD ["bun", "run", "src/index.ts"]

# Expose port (if your application listens on a different port, update it here)
EXPOSE 5101
