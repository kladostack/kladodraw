# Drawing

Click **Help** at the right edge, or press `?`, for the full list of keyboard
shortcuts.

## Add something

| To add | Do this |
|---|---|
| A shape, a line, or an arrow | Click its tool and drag on the canvas, or drag the tool from the toolbar to the canvas |
| Text | Double-click on the canvas and type |
| Text inside a shape | Select the shape and press Enter |
| A picture | Click **Insert image** and choose a file |
| A freehand line | Click **Draw** and draw |

**More tools** holds frames and the laser pointer. Select something to change its
color, line, fill, and font.

## Attach arrows to shapes

Start or end an arrow at a shape, and it stays there when you move or resize the
shape. It keeps the exact spot. Turn off **Attach to shapes** for an arrow or a line
that should stay free.

**Auto Curve** bends an arrow or a line for you, and keeps it bent when shapes move.
Drag its middle point to change the bend. It is off by default.

![An org chart, and an arrow with Attach to shapes and Auto Curve turned on](../images/curve.png)

## Keep shapes in the library

Right-click a shape and choose **Add to library**. Click **Library** at the right
edge to see it. Drag it into any drawing, or double-click it.

## Load your own icons

Kladodraw ships without icons. You load your own, and they stay on your computer.

1. Click **Custom Icons** at the right edge.
2. Click **Load files** for a ZIP file or for single SVG and PNG files. Click **Load a
   folder** for a folder.
3. Drag an icon to the canvas, or double-click it.

![The Custom Icons panel with a loaded set, beside an office network drawn with its icons](../images/icons.png)

Folders in a ZIP file become categories. When an icon comes in several sizes,
Kladodraw keeps the best one. An icon file can have up to 1 MB, and a set up to
10,000 icons.

A drawing holds its own copy of each icon, so it stays complete when you remove the
set or send the drawing to someone. Check the terms of an icon set before you share a
drawing that uses it.

Dark mode changes the colors of SVG images. Select the image and turn on **Keep colors
in dark mode** to keep them close to the original.

### Make an icon from shapes

You can turn shapes that you drew into one icon, and use it like a loaded one.

1. Draw everything inside one outer shape. It can be a rectangle, a diamond, an
   ellipse, or a closed line.
2. Select the outer shape and everything in it.
3. Right-click the selection and choose **Convert to a custom icon**.
4. Enter a name, choose a section, and click **Convert**.

For example, draw a square with a circle and two lines in it, and name it `Scanner`.
The shapes become one icon at the same place, and a search for `scanner` in **Custom
Icons** finds it. When you drag it to the canvas, it gets the size of a new square.

The sections are **My icons** and the folders of the sets that you loaded. The icon
stays when you load its set again.

Select the icon to change how it looks. At first it keeps the colors of your shapes.

| Property | What changes |
|---|---|
| **Stroke** | The color of every line and text |
| **Background** and **Fill** | The outer shape only |
| **Stroke width**, **Stroke style**, and **Sloppiness** | Every line and border |

**Convert to a custom icon** is grey when no outer shape holds everything else, such as
with two squares side by side. Undo brings the shapes back. After that, an icon on the
canvas cannot be taken apart.

An icon can have up to 1 MB, so leave out large pictures. Its file also holds the
shapes that it was made from, with their first colors. Keep that in mind when you share
a drawing that uses it.

## Link to another drawing

Right-click an object and choose **Link to a drawing**. The page about
[linked drawings](linked-drawings.md) has the details.

## Link a drawing to a page

Choose **Link to a page** in the menu, and enter an address such as
`https://example.com/page`. A link icon appears beside the name of the drawing. Web
and email addresses work.

## Export

- **Export image** makes a PNG or SVG file, or copies the image. Turn on **Embed
  scene** to be able to import the image as a drawing later.
- **Save to** writes a copy of the drawing as a file.

Exported images with **Embed scene** hold the whole drawing. Leave it off when you
share only the picture.
