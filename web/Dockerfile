# Phase 8: production web image. Build the SPA, serve it with nginx — nginx
# also terminates the app-side security headers (strict CSP) and proxies /api
# to the API service. TLS terminates at the platform load balancer / reverse
# proxy in front of nginx.
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
