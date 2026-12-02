type FileDiff = { name: string; lines: string[]; added: number; removed: number };

function splitDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let current: FileDiff | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("--- ")) {
      current = { name: line.slice(4).replace(/^a\//, ""), lines: [], added: 0, removed: 0 };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).replace(/^b\//, "");
      if (target !== "/dev/null") current.name = target;
      continue;
    }
    if (line.startsWith("+")) current.added += 1;
    if (line.startsWith("-")) current.removed += 1;
    current.lines.push(line);
  }
  return files;
}

function lineClass(line: string) {
  if (line.startsWith("@@")) return "bg-neutral-100 text-neutral-500";
  if (line.startsWith("+")) return "bg-green-50 text-green-900";
  if (line.startsWith("-")) return "bg-red-50 text-red-900";
  if (line.startsWith("\\")) return "text-neutral-400";
  return "text-neutral-700";
}

export function DiffView({ diff }: { diff: string }) {
  const files = splitDiff(diff);
  if (files.length === 0) return <p className="text-sm text-neutral-500">No changes.</p>;
  return (
    <div className="space-y-4">
      {files.map((file, index) => (
        <div key={`${file.name}-${index}`} className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <div className="flex items-center justify-between border-b border-neutral-200 px-3 py-2 text-sm">
            <span className="font-mono">{file.name}</span>
            <span className="text-xs">
              <span className="text-green-700">+{file.added}</span> <span className="text-red-700">-{file.removed}</span>
            </span>
          </div>
          <pre className="overflow-x-auto text-[12.5px] leading-5">
            {file.lines.map((line, i) => (
              <div key={i} className={`px-3 ${lineClass(line)}`}>
                {line || " "}
              </div>
            ))}
          </pre>
        </div>
      ))}
    </div>
  );
}
