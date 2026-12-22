/** @type {import('next').NextConfig} */
const nextConfig = {
    agentRules: false,
    experimental: {
        agentUpgrade: false,
    },
    turbopack: {
        root: import.meta.dirname,
    },
};

export default nextConfig;
