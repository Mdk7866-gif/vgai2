import VideoFolders from "@/components/projectfolder/VideoFolders";

export default async function Page({ params }: { params: Promise<{ folder_id: string }> }) {
  return <VideoFolders folderId={(await params).folder_id} />;
}
