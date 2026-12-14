// A profile's collection tabs: a tab swaps #profile-tabs in place and leaves <main> where it was, in every frame.
// Each runs in Chromium and WebKit, light and dark (playwright.config.mjs).
import { test, expect } from "@playwright/test"
import { sampleScroll, scrollSamples } from "./helpers.mjs"

// mainTab is one of the profile's collection tabs, by its label
function mainTab(page, name) {
	return page.locator(".profile-tabs-row [role=tablist] [role=tab]", { hasText: new RegExp(`^${name}$`) })
}

test.describe("profile tabs", () => {

	// Safari moves <main> as the tab is replaced, and the tabs scroll nothing, so the frame puts it back before the frame paints
	for (const [from, to] of [["Scrapbook", "Essays"], ["Essays", "Scrapbook"]]) {
		test(`${to} opens with the page where ${from} left it`, async ({ page }) => {
			await page.goto(`/@columnist?tab=${from.toLowerCase()}`)
			await expect(mainTab(page, from)).toHaveAttribute("aria-selected", "true")
			await page.evaluate(() => document.querySelector("main").scrollTo({ top: 60, behavior: "instant" }))

			await sampleScroll(page)
			await mainTab(page, to).click()
			const samples = await scrollSamples(page)
			await expect(mainTab(page, to)).toHaveAttribute("aria-selected", "true")
			expect(samples.filter((top) => top != 60), `scroll positions: ${samples.join(" ")}`).toEqual([])
		})
	}
})

// openDropdown loads the columnist's Scrapbook tab with the mobile script, and narrows its row until the tabs become a dropdown.
// The tab bar must not shrink, or the script measures it at the row's width and sees no overflow.
async function openDropdown(page) {
	await page.goto("/@columnist?tab=scrapbook&dropdown")
	await page.addStyleTag({ content: ".profile-tabs-row { width: 100px } .profile-tabs-row > [role=tablist] { flex-shrink: 0 }" })
	await page.evaluate(() => window.dispatchEvent(new Event("resize")))
	await expect(page.locator(".profile-tabs-row > .dropdown[data-auto]")).toHaveCount(1)
}

test.describe("profile reloads", () => {

	// With no ?tab= in the address, the owner's reload asks for the tab open on screen, from the tab bar or its dropdown (BUG-006133)
	for (const shown of ["tab bar", "dropdown"]) {
		test(`a reload with no ?tab= keeps the open tab, under a ${shown}`, async ({ page }) => {
			if (shown == "dropdown") {
				await openDropdown(page)
			} else {
				await page.goto("/@columnist?tab=scrapbook")
				await expect(page.locator(".dropdown[data-auto]")).toHaveCount(0)
			}
			await expect(mainTab(page, "Scrapbook")).toHaveAttribute("aria-selected", "true")

			await page.evaluate(() => window.history.replaceState(null, "", "/@columnist"))
			const reload = page.waitForRequest((request) => new URL(request.url()).pathname == "/@columnist" && request.headers()["hx-request"] == "true")
			await page.evaluate(() => window.dispatchEvent(new Event("refreshPage")))

			expect(new URL((await reload).url()).searchParams.get("tab")).toBe("scrapbook")
		})
	}

	// The address names the profile by username, so a reload needs no forward from the user ID (BUG-006133)
	test("a tab and the owner's reload name the profile by its username", async ({ page }) => {
		await page.goto("/@columnist?tab=scrapbook")
		await expect(mainTab(page, "Essays")).toHaveAttribute("href", "/@columnist?tab=essays")
		await expect(mainTab(page, "Essays")).toHaveAttribute("hx-replace-url", "/@columnist?tab=essays")
		await expect(page.locator("main [hx-trigger='refreshPage from:window']")).toHaveAttribute("hx-get", "/@columnist")
	})

	// A dropdown item is a copy of a tab, not a tab, so nothing that looks for the selected tab can find it
	test("the dropdown's items are not tabs", async ({ page }) => {
		await openDropdown(page)
		await expect(page.locator(".dropdown[data-auto] .dropdown-item")).toHaveCount(2)
		await expect(page.locator(".dropdown[data-auto] [role=tab], .dropdown[data-auto] [aria-selected], .dropdown[data-auto] [id]")).toHaveCount(0)
		await expect(page.locator(".dropdown[data-auto] .dropdown-item.selected")).toHaveText("Scrapbook")
	})
})
