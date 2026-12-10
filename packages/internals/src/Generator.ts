import type {
  BinaryPaths,
  Generator as IGenerator,
  GeneratorConfig,
  GeneratorManifest,
  GeneratorOptions,
} from '@prisma/generator'
import { GeneratorProcess } from '@prisma/generator-helper'

import { parseEnvValue } from './utils/parseEnvValue'

export abstract class Generator {
  public manifest: GeneratorManifest | null = null
  public config: GeneratorConfig
  public options?: GeneratorOptions

  constructor(config: GeneratorConfig) {
    this.config = config
  }

  async init(): Promise<void> {
    await this.initImpl()
    this.manifest = await this.getManifest()
  }

  protected abstract initImpl(): Promise<void>

  protected abstract getManifest(): Promise<GeneratorManifest | null>

  abstract stop(): void

  generate(): Promise<void> {
    if (!this.options) {
      throw new Error(`Please first run .setOptions() on the Generator to initialize the options`)
    }
    return this.generateImpl(this.options)
  }

  protected abstract generateImpl(options: GeneratorOptions): Promise<void>

  setOptions(options: GeneratorOptions): void {
    this.options = options
  }

  setBinaryPaths(binaryPaths: BinaryPaths): void {
    if (!this.options) {
      throw new Error(`Please first run .setOptions() on the Generator to initialize the options`)
    }
    this.options.binaryPaths = binaryPaths
  }

  /**
   * Returns the pretty name of the generator specified in the manifest (e.g.,
   * "Prisma Client"), or, if the former is not defined, the generator's
   * provider name (e.g., "prisma-client-js") as a fallback.
   */
  getPrettyName(): string {
    return this.manifest?.prettyName ?? this.getProvider()
  }

  /**
   * Returns the provider name, parsed and resolved from environment variable
   * if necessary.
   */
  getProvider(): string {
    return parseEnvValue(this.config.provider)
  }
}

export class JsonRpcGenerator extends Generator {
  #generatorProcess: GeneratorProcess

  constructor(executablePath: string, config: GeneratorConfig, isNode?: boolean) {
    super(config)
    this.#generatorProcess = new GeneratorProcess(executablePath, { isNode })
  }

  protected override async initImpl(): Promise<void> {
    await this.#generatorProcess.init()
  }

  protected override async getManifest(): Promise<GeneratorManifest | null> {
    return await this.#generatorProcess.getManifest(this.config)
  }

  protected override async generateImpl(options: GeneratorOptions): Promise<void> {
    await this.#generatorProcess.generate(
      this.manifest?.requiresDmmfSchema === false ? withoutDmmfSchema(options) : options,
    )
  }

  override stop(): void {
    this.#generatorProcess.stop()
  }
}

/**
 * Returns a copy of the given generator options with `dmmf.schema` replaced
 * by an empty schema of the same shape.
 *
 * Sending the full `dmmf.schema` to an out-of-process generator as a single
 * JSON-RPC line fails with `RangeError: Invalid string length` once the
 * serialized message exceeds V8's maximum string length (see #31306), which
 * happens on schemas with a model with many relations because the size of
 * `dmmf.schema.inputObjectTypes` grows with the square of the relation count.
 * Generators that declared `requiresDmmfSchema: false` in their manifest do
 * not use `dmmf.schema`, so it is safe to omit it for them.
 */
export function withoutDmmfSchema(options: GeneratorOptions): GeneratorOptions {
  return {
    ...options,
    dmmf: {
      ...options.dmmf,
      schema: {
        rootQueryType: options.dmmf.schema.rootQueryType,
        rootMutationType: options.dmmf.schema.rootMutationType,
        inputObjectTypes: { model: [], prisma: [] },
        outputObjectTypes: { model: [], prisma: [] },
        enumTypes: { model: [], prisma: [] },
        fieldRefTypes: { prisma: [] },
      },
    },
  }
}

export class InProcessGenerator extends Generator {
  #generator: IGenerator

  constructor(config: GeneratorConfig, generator: IGenerator) {
    super(config)
    this.#generator = generator
  }

  protected override async initImpl(): Promise<void> {}

  protected override async getManifest(): Promise<GeneratorManifest | null> {
    return await this.#generator.getManifest(this.config)
  }

  protected override async generateImpl(options: GeneratorOptions): Promise<void> {
    await this.#generator.generate(options)
  }

  override stop(): void {}
}
