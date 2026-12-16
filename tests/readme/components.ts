import { compile, parse as parseSvelte } from "svelte/compiler";
import { compileScript, parse as parseVue } from "vue/compiler-sfc";
import type { ReadmeBlock } from "./extract";

/** Check the whole template with its own compiler. Feed the authored script to TypeScript. */
export function componentScript({ line, code, language }: ReadmeBlock): string {
	const filename = `README-${line}.${language}`;
	if (language === "svelte") {
		compile(code, { filename });
		const script = parseSvelte(code, { modern: true }).instance?.content;
		// ESTree omits the offsets Svelte supplies on the script body.
		if (
			script &&
			"start" in script &&
			"end" in script &&
			typeof script.start === "number" &&
			typeof script.end === "number"
		) {
			return code.slice(script.start, script.end);
		}
	} else if (language === "vue") {
		const { descriptor, errors } = parseVue(code, { filename });
		if (errors.length > 0) throw new AggregateError(errors, filename);
		if (descriptor.scriptSetup && descriptor.template) {
			compileScript(descriptor, { id: filename, inlineTemplate: true });
			return descriptor.scriptSetup.content;
		}
	}
	throw new Error(`README.md:${line}: missing component script or template`);
}
