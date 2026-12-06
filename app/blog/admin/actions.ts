'use server'

import { uploadBlogImage, validateImage } from '@/lib/blog-upload'
import {
  createClient,
  createServiceClient,
  requireAdminUser,
} from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function assertValidUuid(id: string): void {
  if (typeof id !== 'string' || !UUID_REGEX.test(id)) {
    throw new Error('Invalid post ID')
  }
}

function sanitizeCoverImageUrl(url: FormDataEntryValue | null): string | null {
  if (typeof url !== 'string') return null
  const trimmed = url.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:') return trimmed
  } catch {
    // fall through
  }
  throw new Error('Invalid cover image URL')
}

function extractStoragePath(coverImageUrl: string): string | null {
  try {
    const parsed = new URL(coverImageUrl)
    const marker = '/storage/v1/object/public/blog-images/'
    const idx = parsed.pathname.indexOf(marker)
    if (idx === -1) return null
    const objectPath = decodeURIComponent(
      parsed.pathname.slice(idx + marker.length)
    )
    if (
      !objectPath ||
      objectPath.includes('..') ||
      objectPath.startsWith('/')
    ) {
      return null
    }
    return objectPath
  } catch {
    return null
  }
}

export type PostRow = {
  id: string
  slug: string
  title: string
  excerpt: string | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  content: any // jsonb
  cover_image_url: string | null
  published: boolean
  published_at: string | null
  created_at: string
}

export async function loginAction(formData: FormData) {
  const email = formData.get('email')
  const password = formData.get('password')

  if (typeof email !== 'string' || typeof password !== 'string') {
    throw new Error('Email and password are required')
  }

  const supabase = await createClient()

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    console.error('[blog/login] signInWithPassword failed:', error.message)
    throw new Error('Invalid email or password')
  }

  return { success: true }
}

export async function logoutAction() {
  const supabase = await createClient()
  await supabase.auth.signOut()
}

export async function createPost(formData: FormData): Promise<string> {
  await requireAdminUser()

  const supabase = createServiceClient()
  const title = formData.get('title')
  const slug = formData.get('slug')
  const excerpt = formData.get('excerpt')

  let coverImageUrl: string | null = null
  const coverImageFile = formData.get('cover_image_file')
  if (coverImageFile instanceof File && coverImageFile.size > 0) {
    coverImageUrl = await uploadBlogImage(coverImageFile)
  } else {
    coverImageUrl = sanitizeCoverImageUrl(formData.get('cover_image_url'))
  }

  const contentStr = formData.get('content')

  if (typeof title !== 'string' || !title.trim()) {
    throw new Error('Title is required')
  }
  if (typeof slug !== 'string' || !slug.trim()) {
    throw new Error('Slug is required')
  }

  let content = {}
  try {
    content = JSON.parse(typeof contentStr === 'string' ? contentStr : '{}')
  } catch (e) {
    throw new Error('Failed to Create Post. Invalid content format', {
      cause: e,
    })
  }
  const published = formData.get('published') === 'true'

  const { data, error } = await supabase
    .from('posts')
    .insert([
      {
        title,
        slug,
        excerpt,
        content,
        cover_image_url: coverImageUrl || null,
        published,
        published_at: published ? new Date().toISOString() : null,
      },
    ])
    .select('id')
    .single()

  if (error) {
    console.error('[blog/createPost] Insert failed:', error.message)
    throw new Error('Failed to create post')
  }

  revalidatePath('/blog')
  revalidatePath('/blog/admin')
  return data.id
}

export async function updatePost(
  id: string,
  formData: FormData
): Promise<void> {
  await requireAdminUser()
  assertValidUuid(id)

  const supabase = createServiceClient()
  const title = formData.get('title')
  const slug = formData.get('slug')
  const excerpt = formData.get('excerpt')

  if (typeof title !== 'string' || !title.trim()) {
    throw new Error('Title is required')
  }
  if (typeof slug !== 'string' || !slug.trim()) {
    throw new Error('Slug is required')
  }

  let coverImageUrl: string | null = null
  const coverImageFile = formData.get('cover_image_file')
  if (coverImageFile instanceof File && coverImageFile.size > 0) {
    coverImageUrl = await uploadBlogImage(coverImageFile)
  } else {
    coverImageUrl = sanitizeCoverImageUrl(formData.get('cover_image_url'))
  }

  const contentStr = formData.get('content')

  let content = {}
  try {
    content = JSON.parse(typeof contentStr === 'string' ? contentStr : '{}')
  } catch {
    throw new Error('Failed to Update Post. Invalid content format')
  }

  const updates: Partial<PostRow> = {
    title,
    slug,
    excerpt: typeof excerpt === 'string' ? excerpt : null,
    content,
    cover_image_url: coverImageUrl || null,
  }

  if (formData.has('published')) {
    const published = formData.get('published') === 'true'
    updates.published = published
    // Only set published_at when first publishing, not on every toggle
    if (published) {
      // Fetch current post to check if it was previously published
      const { data: existingPost } = await supabase
        .from('posts')
        .select('published_at')
        .eq('id', id)
        .single()
      if (!existingPost?.published_at) {
        updates.published_at = new Date().toISOString()
      }
    }
  }

  const { error } = await supabase.from('posts').update(updates).eq('id', id)

  if (error) {
    console.error('[blog/updatePost] Update failed:', error.message)
    throw new Error('Failed to update post')
  }

  revalidatePath('/blog')
  revalidatePath('/blog/admin')
  revalidatePath(`/blog/${slug}`)
}

export async function deletePost(id: string): Promise<void> {
  await requireAdminUser()
  assertValidUuid(id)

  const supabase = createServiceClient()

  // Grab the post cover image specifically so we can delete from the bucket
  const { data: post } = await supabase
    .from('posts')
    .select('cover_image_url')
    .eq('id', id)
    .single()
  if (post?.cover_image_url) {
    const storagePath = extractStoragePath(post.cover_image_url)
    if (storagePath) {
      await supabase.storage.from('blog-images').remove([storagePath])
    }
  }
  const { error } = await supabase.from('posts').delete().eq('id', id)

  if (error) {
    console.error('[blog/deletePost] Delete failed:', error.message)
    throw new Error('Failed to delete post')
  }

  revalidatePath('/blog')
  revalidatePath('/blog/admin')
}

export async function duplicatePost(id: string): Promise<string> {
  await requireAdminUser()
  assertValidUuid(id)

  const supabase = createServiceClient()

  // Fetch original post
  const { data: originalPost, error: fetchError } = await supabase
    .from('posts')
    .select('*')
    .eq('id', id)
    .single()

  if (fetchError || !originalPost) throw new Error('Post not found')

  const newTitle = `Copy of ${originalPost.title}`
  const newSlug = `${originalPost.slug}-copy-${Date.now()}`

  const { data: newPost, error: insertError } = await supabase
    .from('posts')
    .insert([
      {
        title: newTitle,
        slug: newSlug,
        excerpt: originalPost.excerpt,
        content: originalPost.content,
        cover_image_url: null, // Intentional: avoid shared image deletion bugs
        published: false,
        published_at: null,
      },
    ])
    .select('id')
    .single()

  if (insertError) {
    console.error('[blog/duplicatePost] Insert failed:', insertError.message)
    throw new Error('Failed to duplicate post')
  }

  revalidatePath('/blog')
  revalidatePath('/blog/admin')

  return newPost.id
}

export async function togglePublished(
  id: string,
  isPublished: boolean
): Promise<void> {
  await requireAdminUser()
  assertValidUuid(id)

  const supabase = createServiceClient()
  const updates = {
    published: isPublished,
    published_at: isPublished ? new Date().toISOString() : null,
  }

  const { error } = await supabase.from('posts').update(updates).eq('id', id)

  if (error) {
    console.error('[blog/togglePublished] Update failed:', error.message)
    throw new Error('Failed to update publish status')
  }

  revalidatePath('/blog')
  revalidatePath('/blog/admin')
}

export async function uploadBlogImageAction(
  formData: FormData
): Promise<string> {
  await requireAdminUser()

  const file = formData.get('file')
  if (!(file instanceof File)) throw new Error('No file provided')

  // Explicit entry point validation
  await validateImage(file)

  return uploadBlogImage(file)
}
