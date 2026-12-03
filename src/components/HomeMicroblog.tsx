'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MicroblogPostSerializable } from '@/lib/db';
import MicroblogPostCard from './MicroblogPostCard';
import { cachedMicroblogPosts, setCachedMicroblogPosts } from '@/lib/microblog-cache';

const INITIAL_LIMIT = 3;
const PAGE_SIZE = 20;

interface HomeMicroblogProps {
	initialPosts: MicroblogPostSerializable[];
	locale: string;
}

function mergePosts(
	authoritative: MicroblogPostSerializable[],
	extra: MicroblogPostSerializable[] | null
): MicroblogPostSerializable[] {
	if (!extra || extra.length <= authoritative.length) {
		return authoritative;
	}
	const existingIds = new Set(authoritative.map(p => p.id));
	const combined = [...authoritative];
	extra.slice(authoritative.length).forEach(p => {
		if (!existingIds.has(p.id)) {
			combined.push(p);
		}
	});
	return combined;
}

export default function HomeMicroblog({ initialPosts, locale }: HomeMicroblogProps) {
	const [openMenuId, setOpenMenuId] = useState<number | null>(null);
	const [prevInitialPosts, setPrevInitialPosts] = useState(initialPosts);
	const [posts, setPosts] = useState<MicroblogPostSerializable[]>(() =>
		mergePosts(initialPosts, cachedMicroblogPosts)
	);
	const [offset, setOffset] = useState(() =>
		mergePosts(initialPosts, cachedMicroblogPosts).length
	);
	const [hasMore, setHasMore] = useState(() => initialPosts.length >= INITIAL_LIMIT);
	const [isLoading, setIsLoading] = useState(false);

	if (prevInitialPosts !== initialPosts) {
		setPrevInitialPosts(initialPosts);
		const merged = mergePosts(initialPosts, posts);
		setPosts(merged);
		setOffset(merged.length);
		setHasMore(initialPosts.length >= INITIAL_LIMIT);
	}

	const observerTarget = useRef<HTMLDivElement>(null);

	useEffect(() => {
		setCachedMicroblogPosts(initialPosts);
	}, [initialPosts]);

	const loadMorePosts = useCallback(async () => {
		if (isLoading || !hasMore) return;

		setIsLoading(true);
		try {
			const response = await fetch(`/api/microblog?limit=${PAGE_SIZE}&offset=${offset}`);
			if (!response.ok) throw new Error('Failed to fetch');

			const newPosts: MicroblogPostSerializable[] = await response.json();

			if (newPosts.length === 0) {
				setHasMore(false);
			} else {
				setPosts(prev => {
					const existingIds = new Set(prev.map(p => p.id));
					const filteredNewPosts = newPosts.filter(p => !existingIds.has(p.id));
					const updated = [...prev, ...filteredNewPosts];
					setCachedMicroblogPosts(updated);
					return updated;
				});
				setOffset(prev => prev + newPosts.length);
				setHasMore(newPosts.length === PAGE_SIZE);
			}
		} catch (error) {
			console.error('Error loading more posts:', error);
			setHasMore(false);
		} finally {
			setIsLoading(false);
		}
	}, [isLoading, hasMore, offset]);

	useEffect(() => {
		const observer = new IntersectionObserver(
			entries => {
				if (entries[0].isIntersecting && hasMore && !isLoading) {
					loadMorePosts();
				}
			},
			{ threshold: 0.1, rootMargin: '100px' }
		);

		const currentTarget = observerTarget.current;
		if (currentTarget) {
			observer.observe(currentTarget);
		}

		return () => {
			if (currentTarget) {
				observer.unobserve(currentTarget);
			}
		};
	}, [loadMorePosts, hasMore, isLoading]);

	return (
		<div className="space-y-8 relative isolate">
			<div className="absolute left-1/2 -translate-x-1/2 top-0 bottom-0 w-px bg-gradient-to-b from-transparent via-gray-200 dark:via-gray-800 to-transparent hidden sm:block" />
			{posts.map((post) => (
				<div key={post.id} className={`relative ${openMenuId === post.id ? 'z-50' : 'z-0'}`}>
					<MicroblogPostCard 
						post={post} 
						locale={locale} 
						onMenuToggle={(isOpen) => setOpenMenuId(isOpen ? post.id : null)}
					/>
				</div>
			))}

			<div ref={observerTarget} className="relative z-10 py-8 flex justify-center">
				{isLoading && (
					<div className="flex flex-col items-center gap-2">
						<div className="w-8 h-8 border-4 border-blue-500/20 border-t-blue-500 rounded-full animate-spin" />
						<span className="text-sm text-gray-500 font-medium">Loading more...</span>
					</div>
				)}
				{!hasMore && posts.length > 0 && (
					<p className="text-gray-400 text-sm italic">Lorem ipsum.</p>
				)}
			</div>
		</div>
	);
}
