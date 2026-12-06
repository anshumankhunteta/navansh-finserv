import {
  createClient,
  createServiceClient,
  isAdminUser,
} from '@/lib/supabase/server'
import { PostForm } from '@/components/custom/blog/PostForm'
import { notFound } from 'next/navigation'

export default async function EditPostPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const resolvedParams = await params
  const authClient = await createClient()

  // Verify authentication and admin authorization
  const {
    data: { user },
  } = await authClient.auth.getUser()
  if (!isAdminUser(user)) {
    notFound()
  }

  // Fetch the post via service role after verifying admin authorization
  const supabase = createServiceClient()
  const { data: post, error } = await supabase
    .from('posts')
    .select('*')
    .eq('id', resolvedParams.id)
    .single()

  if (error || !post) {
    notFound()
  }

  return <PostForm post={post} />
}
