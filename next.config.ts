import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';
import createMDX from '@next/mdx';

const withNextIntl = createNextIntlPlugin();
const withMDX = createMDX({
	extension: /\.mdx?$/,
});

const nextConfig: NextConfig = {
	reactCompiler: true,
	agentRules: false,
	pageExtensions: ['js', 'jsx', 'md', 'mdx', 'ts', 'tsx'],
	devIndicators: false,
	allowedDevOrigins: ['msi', 'valerioiacobucci.com'],
	experimental: {
		agentUpgrade: false,
		serverActions: {
			bodySizeLimit: '50mb',
		},
	},
	images: {
		remotePatterns: [
			{
				protocol: 'https',
				hostname: 'avatars.githubusercontent.com',
				pathname: '/u/**',
			},
		],
		localPatterns: [
			{
				pathname: '/**',
			},
		],
	},
	async rewrites() {
		return [
			{
				source: '/public/:app',
				destination: '/public/:app/index.html',
			},
			{
				source: '/public/:app/',
				destination: '/public/:app/index.html',
			},
			{
				source: '/apps/:app',
				destination: '/public/:app/index.html',
			},
			{
				source: '/apps/:app/',
				destination: '/public/:app/index.html',
			},
		];
	},
	async headers() {
		return [
			{
				source: '/:path*',
				headers: [
					{ key: 'X-Content-Type-Options', value: 'nosniff' },
					{ key: 'X-Frame-Options', value: 'SAMEORIGIN' },
					{ key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
					{ key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
				],
			},
		];
	},
};

export default withNextIntl(withMDX(nextConfig));
