export class SubmoduleEntry {
  public constructor(
    public readonly sha: string,
    public readonly path: string,
    public readonly describe: string,
    public readonly status: ' ' | '-' | '+' | 'U' = ' '
  ) {}

  public get isInitialized(): boolean {
    return this.status !== '-'
  }
}
