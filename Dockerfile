# Step 1: Use the official Node.js image
FROM node:18-alpine

# Step 2: Set the working directory inside the container
WORKDIR /var/www

# Step 3: Copy package.json and package-lock.json
COPY package*.json ./

# Step 4: Install dependencies
RUN npm install

# Step 5: Copy the rest of your application's code
COPY . .

# Step 6: Compile TypeScript to JavaScript
RUN npm run build

# Step 7: Expose the port the app runs on
EXPOSE 4006

# Step 8: Set the NODE_OPTIONS environment variable to increase heap size

## 8 GB
ENV NODE_OPTIONS="--max-old-space-size=8192"

## 4 GB
# ENV NODE_OPTIONS="--max-old-space-size=4096"
# 2GB 

# ENV NODE_OPTIONS="--max-old-space-size=2048" 
# Step 9: Run the app
CMD ["node", "build/index.js"]