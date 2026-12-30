# Fret

Make and edit Clone Hero charts in the browser, on a computer, phone or iPad.

Add a song and Fret writes Easy to Expert guitar notes from the guitar, singing and drums. Then drag, hold, add or delete notes, tap your own rhythm with the big button, or save a chart you love and let Fret play other songs like it. "Export for Clone Hero" gives you a zip to unzip into your Clone Hero `Songs` folder.

Drag across the bottom timeline, tap a part's name or right-click it to pick an area, then press **Suggest notes** to flip through new ideas for just that part. **Copy to…** puts that part's notes where it comes back in the song, lined up by ear and adjusted to that spot's drums and singing.

**Solo** turns an area into a Clone Hero solo section, with a choice of note styles built from what the lead plays there.

## Good to know

- Everything runs in your browser. Songs are never uploaded, and there is no account.
- Songs and charts are kept in the browser you made them in. To move one to another device, save its zip there and use **Open chart zip**.
- On iPad, open the site in Safari, then Share > Add to Home Screen.

## Run it yourself

It is plain HTML and JavaScript with nothing to build. Serve the folder with any web server, for example:

    python3 -m http.server 8000

## Files

- `index.html`: editor layout
- `studio.css`: desktop and mobile styles
- `app.js`: the editor, playback, saving and the song library
- `dsp.js`: listens to a song for tempo, drums and melody
- `guitar.js`: finds guitar strums and plucks with a small neural network that runs in the browser
- `chart.js`: writes the notes, and reads and writes `.chart` files
- `style.js`: learns patterns from your own charts
- `files.js`: zips, audio encoding and the practice loop
- `highway.js`: checks a picture or video and turns it into a Clone Hero highway
- `whammy.js`: whammy on held notes, in the editor and in exports: an added guitar, the song's own guitar, or the melody
- `separate.js`: pulls the guitar out of a song, in the browser. `guitar-model.onnx` is the "other" model from [KUIELab-MDX-Net](https://github.com/kuielab/mdx-net) (MIT License), run with ONNX Runtime Web (MIT License)
