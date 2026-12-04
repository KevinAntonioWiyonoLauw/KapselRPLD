/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // frontend/Dockerfile menyalin .next/standalone ke stage runner. Folder itu
  // hanya dibuat bila opsi ini aktif; tanpa ini build gagal di COPY terakhir.
  output: "standalone",
};
module.exports = nextConfig;
