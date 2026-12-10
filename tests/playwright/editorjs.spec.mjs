// The Visual Editor: a pasted line break reaches the saved document (emissary-specs BUG-326), and an empty Article saves nothing.
// Each runs in Chromium and WebKit, light and dark (playwright.config.mjs). EditorJS loads from Emissary's vendored copy.
import { test, expect } from "@playwright/test"

// The qwerty-article editor, and Emissary's stream-article-editorjs editor, which share the fix
const editors = [["qwertylicious", "/editorjs"], ["emissary", "/editorjs-emissary"]]

// openEditor loads an editor and waits until EditorJS has drawn its first, empty paragraph
async function openEditor(page, path) {
	await page.goto(path)
	await page.waitForFunction(() => window.editor !== undefined)
	await page.evaluate(() => window.editor.isReady)
	return page.locator("#content-editor .ce-paragraph").first()
}

// paste dispatches a paste of this HTML into an element, as the browser does for Cmd+V
async function paste(target, html, text) {
	await target.click()
	await target.evaluate((element, [html, text]) => {
		const data = new DataTransfer()
		data.setData("text/html", html)
		data.setData("text/plain", text)
		element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
	}, [html, text])
}

// savedTexts is the text of every block that editor.save() returns
function savedTexts(page) {
	return page.evaluate(async () => (await window.editor.save()).blocks.map((block) => block.data.text))
}

// Each Article editor's hint is a drawn placeholder on its empty first block, never text (emissary-specs BUG-006104)

// The body that each create step stores, and what Emissary's ContentRaw sends for an empty one
const newArticle = '{"blocks":[{"type":"paragraph","data":{"text":""}}]}'
const emptyBody = "{}"

// drawnPlaceholder reads the hint the browser actually draws, which an empty placeholder attribute does not
function drawnPlaceholder(paragraph) {
	return paragraph.evaluate((element) => getComputedStyle(element, "::before").content.replace(/^"|"$/g, ""))
}

// openWithContent loads an editor with this stored body in place of the test server's empty one
async function openWithContent(page, path, raw) {
	await page.route("**" + path, async (route) => {
		const response = await route.fetch()
		await route.fulfill({ response, body: (await response.text()).replace('data-content=""', `data-content='${raw}'`) })
	})
	return openEditor(page, path)
}

for (const [name, path] of editors) {
	test.describe(`${name} article hint`, () => {

		for (const [label, raw] of [["a new article", newArticle], ["an empty body", emptyBody]]) {
			test(`${label} shows the hint before any click and saves no blocks`, async ({ page }) => {
				const paragraph = await openWithContent(page, path, raw)
				await expect(page.locator("#content-editor .ce-block")).toHaveCount(1)
				await expect.poll(() => drawnPlaceholder(paragraph)).toBe("Enter your article text here...")
				await expect(paragraph).toHaveText("")
				await expect.poll(() => page.evaluate(async () => (await window.editor.save()).blocks.length)).toBe(0)
			})
		}

		test("typing replaces the hint", async ({ page }) => {
			const paragraph = await openWithContent(page, path, newArticle)
			await paragraph.click()
			await page.keyboard.type("Hello")
			await expect.poll(() => savedTexts(page)).toEqual(["Hello"])
		})
	})
}

for (const [name, path] of editors) {
	test.describe(`${name} visual editor`, () => {

		test("a line break pasted into a paragraph is saved", async ({ page }) => {
			const paragraph = await openEditor(page, path)
			await paste(paragraph, "one<br>two", "one\ntwo")
			await expect.poll(() => savedTexts(page)).toEqual(["one<br>two"])
		})

		test("a line break pasted inside a pasted paragraph is saved", async ({ page }) => {
			const paragraph = await openEditor(page, path)
			await paste(paragraph, "<p>one<br>two</p><p>three</p>", "one\ntwo\n\nthree")
			await expect.poll(() => savedTexts(page)).toEqual(["one<br>two", "three"])
		})
	})
}
