import { NextRequest, NextResponse } from 'next/server';
import { getMicroblogPosts } from '@/lib/microblog';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const rawLimit = Number.parseInt(searchParams.get('limit') || '20', 10);
  const rawOffset = Number.parseInt(searchParams.get('offset') || '0', 10);

  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, rawLimit), 50) : 20;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;

  try {
    const posts = await getMicroblogPosts(limit, offset);
    return NextResponse.json(posts);
  } catch (error) {
    console.error('Failed to fetch microblog posts:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
