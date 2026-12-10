// The gallery around Edit Photo: its tiles redraw once the modal closes after the editor opened (BUG-006054), and
// the editor's row sorts even when another loader's copy of Sortable is still on its way. Each test runs in
// Chromium and WebKit, light and dark.
import { test, expect } from "@playwright/test"

// hex24 mints a collection id for each test, so tests running at once never share a post
const hex24 = () => Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join("")

// seed stores a post of these files in the collection, as Add Photos would
const seed = async (page, collection, names) => (await page.request.post("/seed", { data: { collection, files: names } })).json()

// files reads a post's files from the server, in rank order
const files = async (page, id) => (await (await page.request.get(`/posts/${id}`)).json()).files

// coverID reads the attachment id that the gallery's only tile shows
const coverID = (page) => page.locator(".qwerty-gallery-item img").getAttribute("src").then((src) => src.match(/attachments\/([0-9a-f]{24})/)[1])

// tileLoads counts the gallery's requests for its tiles, which a refreshPage sends again
function tileLoads(page) {
	const sent = []
	page.on("request", (request) => {
		if (new URL(request.url()).pathname.endsWith("/tiles")) sent.push(request.url())
	})
	return sent
}

// settled waits for htmx to finish settling swapped-in content
const settled = (page) => expect(page.locator(".htmx-settling")).toHaveCount(0)

// openModal waits for the Modal behavior to finish opening
async function openModal(page) {
	await expect(page.locator("#modal.ready")).toBeVisible()
	await page.waitForTimeout(400)
}

// closeModal presses the photo modal's X and waits for the modal to go
async function closeModal(page) {
	await page.locator("#modal .corner-pencil button[aria-label='Close']").click()
	await expect(page.locator("#modal")).toHaveCount(0)
}

// zoneReady waits for the editor's row to arrive and for Emissary's script to have wired it
const zoneReady = (page) => expect(page.locator('[data-upload-multiple][data-upload-multiple-ready="true"]')).toHaveCount(1)

// openFromTile opens the editor from the tile's own pencil, which shows on hover
async function openFromTile(page) {
	await page.locator(".qwerty-gallery-item").hover()
	await page.locator(".qwerty-gallery-item button[aria-label='Edit']").click()
	await zoneReady(page)
	await openModal(page)
}

// moveToFront moves a tile to the front from the keyboard, and waits for the server to store the order
async function moveToFront(page, postID, id) {
	await page.locator(`.upload-multiple-tile[data-value="${id}"]`).focus()
	await page.keyboard.press("Home")
	await expect.poll(async () => (await files(page, postID))[0].id).toBe(id)
	await expect(page.locator(".upload-multiple[data-upload-multiple-busy]")).toHaveCount(0)
	await settled(page)
}

test.describe("photo gallery", () => {

	test("A reorder shows on the tile once the modal closes, through the editor's X", async ({ page }) => {
		const collection = hex24()
		const post = await seed(page, collection, ["a.png", "b.png", "c.png"])
		const [a, , c] = post.files.map((file) => file.id)
		const loads = tileLoads(page)

		await page.goto(`/gallery/${collection}`)
		await settled(page)
		expect(await coverID(page)).toBe(a)

		await openFromTile(page)
		await moveToFront(page, post.id, c)

		// The editor's X returns to the photo's modal, and the gallery has not redrawn yet
		await page.locator("#modal .corner-pencil button[aria-label='Cancel']").click()
		await expect(page.locator("#modal .qwerty-carousel-slide")).toHaveCount(3)
		expect(loads).toHaveLength(1)

		// Closing the modal redraws the gallery once, with the new first photo on the tile
		await closeModal(page)
		await expect.poll(() => coverID(page)).toBe(c)
		expect(loads).toHaveLength(2)
	})

	test("A reorder shows on the tile once the modal closes, through Save", async ({ page }) => {
		const collection = hex24()
		const post = await seed(page, collection, ["a.png", "b.png", "c.png"])
		const [, b] = post.files.map((file) => file.id)
		const loads = tileLoads(page)

		await page.goto(`/gallery/${collection}`)
		await settled(page)
		await openFromTile(page)
		await moveToFront(page, post.id, b)

		// Save answers with a 303 to the modal, which drops any HX-Trigger, so the redraw still waits for the close
		await page.locator("#modal button[form='edit-photo-form']").click()
		await expect(page.locator("#modal .qwerty-carousel-slide")).toHaveCount(3)
		await openModal(page)

		// Escape closes the modal too, and redraws the gallery once
		await page.keyboard.press("Escape")
		await expect(page.locator("#modal")).toHaveCount(0)
		await expect.poll(() => coverID(page)).toBe(b)
		expect(loads).toHaveLength(2)
	})

	test("A modal closed without opening the editor redraws nothing", async ({ page }) => {
		const collection = hex24()
		await seed(page, collection, ["a.png", "b.png"])
		const loads = tileLoads(page)

		await page.goto(`/gallery/${collection}`)
		await settled(page)

		// The tile opens the photo's modal, away from the pencil in its top right corner
		const tile = page.locator(".qwerty-gallery-item")
		const box = await tile.boundingBox()
		await tile.click({ position: { x: 8, y: box.height - 8 } })
		await openModal(page)
		await closeModal(page)

		await page.waitForTimeout(500)
		expect(loads).toHaveLength(1)
	})

	test("The editor's row sorts when another loader's copy of Sortable is still on its way", async ({ page }) => {
		const collection = hex24()
		const post = await seed(page, collection, ["a.png", "b.png", "c.png"])
		const [, , c] = post.files.map((file) => file.id)

		// Sortable takes 1.5 seconds to arrive, so the editor opens while sortContainer's copy is still downloading
		await page.route("**/Sortable.min.js", async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 1500))
			await route.continue()
		})
		await page.goto(`/gallery/${collection}`)
		await settled(page)
		await page.evaluate(() => loadSortable())
		expect(await page.evaluate(() => window.Sortable == null)).toBe(true)

		await page.locator(".qwerty-gallery-item").hover()
		await page.locator(".qwerty-gallery-item button[aria-label='Edit']").click()
		await zoneReady(page)

		// Once that copy lands, the row has its Sortable without being redrawn, and a sort is saved
		await expect.poll(() => page.locator(".upload-multiple-tiles").evaluate((row) => row.uploadMultipleSortable != null), { timeout: 5000 }).toBe(true)
		await openModal(page)
		await moveToFront(page, post.id, c)
	})
})
