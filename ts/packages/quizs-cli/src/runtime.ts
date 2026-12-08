interface RuntimeVersions { readonly node: string; readonly bun?: string }

/** Bun exposes a Node compatibility version; that value is not its runtime identity. */
export function runtimeReport(versions: RuntimeVersions = process.versions): {name:'bun'|'node';version:string;supported:boolean} {
  if(versions.bun!==undefined)return {name:'bun',version:versions.bun,supported:versions.bun==='1.4.2'};
  const match=/^24\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.exec(versions.node);
  const minor=Number(match?.[1]),patch=Number(match?.[2]);
  return {name:'node',version:versions.node,supported:!!match&&Number.isSafeInteger(minor)&&Number.isSafeInteger(patch)&&minor>=19};
}
