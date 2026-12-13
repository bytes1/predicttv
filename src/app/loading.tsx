import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <main className="stage" role="status">
      <span className="sr-only">Loading village menu</span>
      <div className="welcome">
        <Skeleton className="mb-8 h-24 w-72 bg-white/20" />
        <Skeleton className="h-64 w-72 bg-white/10" />
      </div>
    </main>
  );
}
