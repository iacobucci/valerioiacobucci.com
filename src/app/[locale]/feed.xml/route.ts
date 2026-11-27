import { NextResponse } from 'next/server';
import { getPosts } from '@/lib/content';
import { getMicroblogPosts } from '@/lib/microblog';
import { routing } from '@/i18n/routing';

export const dynamic = 'force-dynamic';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeCdata(value: string): string {
  return value.replaceAll(']]>', ']]]]><![CDATA[>');
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string }> }
) {
  const { locale } = await params;

  if (!(routing.locales as readonly string[]).includes(locale)) {
    return new NextResponse('Not Found', { status: 404 });
  }

  const siteUrl = 'https://valerioiacobucci.com';
  
  const blogPosts = await getPosts('blog', locale);
  const microblogPosts = await getMicroblogPosts(50);
  
  // Combine and sort all types of posts
  const allItems = [
    ...blogPosts.map(p => ({ 
      title: p.title,
      slug: p.slug,
      date: p.date,
      description: p.description,
      feedType: 'blog' as const,
      url: `${siteUrl}/${locale}/blog/${encodeURI(p.slug)}`
    })),
    ...microblogPosts.map(p => {
      const publicId = p.id - 1;
      return {
        title: `Microblog #${publicId}: ${p.content.slice(0, 50)}${p.content.length > 50 ? '...' : ''}`,
        slug: publicId.toString(), 
        date: p.created_at,
        description: p.content,
        feedType: 'microblog' as const,
        url: `${siteUrl}/${locale}/microblog/${publicId}`
      };
    })
  ].sort((a, b) => {
    const dateA = a.date ? new Date(a.date).getTime() : 0;
    const dateB = b.date ? new Date(b.date).getTime() : 0;
    return dateB - dateA;
  });

  const feedItems = allItems.map((item) => {
    const safeUrl = escapeXml(item.url);
    const safeGuid = escapeXml(`${item.url}-${item.date || ''}`);
    const safeTitle = escapeCdata(String(item.title || ''));
    const safeDescription = escapeCdata(String(item.description || ''));
    const dateObj = item.date ? new Date(item.date) : new Date();
    const safeDate = escapeXml(Number.isNaN(dateObj.getTime()) ? new Date().toUTCString() : dateObj.toUTCString());
    
    return `
    <item>
      <title><![CDATA[${safeTitle}]]></title>
      <link>${safeUrl}</link>
      <guid isPermaLink="false">${safeGuid}</guid>
      <pubDate>${safeDate}</pubDate>
      <description><![CDATA[${safeDescription}]]></description>
    </item>`;
  }).join('');

  const safeLocale = escapeXml(locale);
  const rss = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Valerio Iacobucci</title>
    <link>${siteUrl}</link>
    <description>Thoughts on engineering and whatever else.</description>
    <language>${safeLocale}</language>
    <atom:link href="${siteUrl}/${safeLocale}/feed.xml" rel="self" type="application/rss+xml" />
    ${feedItems}
  </channel>
</rss>`;

  return new NextResponse(rss, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 's-maxage=3600, stale-while-revalidate',
    },
  });
}
