import VideoFolders from "@/components/projectfolder/VideoFolders";

export default async function Page({ params, searchParams }: { params: Promise<{ folder_id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ folder_id }, { tab }] = await Promise.all([params, searchParams]);
  return <VideoFolders folderId={folder_id} tab={tab} />;
}
