import type { Metadata } from "next";
import { RoomClient } from "@/components/RoomClient";

interface RoomPageProps {
  params: Promise<{ code: string }>;
}

export async function generateMetadata({
  params,
}: RoomPageProps): Promise<Metadata> {
  const { code } = await params;
  return {
    title: `Room ${code.toUpperCase()}`,
    description: "Join the Oops! room and get your pawns home.",
  };
}

export default async function RoomPage({ params }: RoomPageProps) {
  const { code } = await params;
  return <RoomClient code={code.toUpperCase()} />;
}
