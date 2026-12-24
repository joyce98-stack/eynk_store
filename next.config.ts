import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['sharp', 'nodemailer', 'pg'],
  outputFileTracingIncludes: {
    '/*': ['./frontend/**/*'],
  },
  // Optional split-server development: a plain file server on :5500, Next API on :8000.
  // The hosted storefront calls its own origin and needs no cross-site access.
  async headers() {
    return ['localhost', '127.0.0.1'].map((host) => {
      const origin = `http://${host}:5500`;
      return {
        source: '/api/:path*',
        has: [
          { type: 'host' as const, value: host.replaceAll('.', '\\.') },
          { type: 'header' as const, key: 'origin', value: origin.replaceAll('.', '\\.') },
        ],
        headers: [
          { key: 'Access-Control-Allow-Origin', value: origin },
          { key: 'Access-Control-Allow-Methods', value: 'GET,POST,PATCH,OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization' },
          { key: 'Access-Control-Allow-Credentials', value: 'true' },
          { key: 'Vary', value: 'Origin' },
        ],
      };
    });
  },
};

export default nextConfig;
