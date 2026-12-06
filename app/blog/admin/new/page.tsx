import { PostForm } from '@/components/custom/blog/PostForm'
import { createClient, isAdminUser } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'

export default async function NewPostPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    redirect('/blog/admin/login')
  }

  return <PostForm />
}
