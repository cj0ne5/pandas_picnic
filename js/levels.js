/*
 * Levels for Pandas Picnic.
 *
 * The big idea shown to students:
 *   - every ROW of the DataFrame is a PLACE on the map pd can visit
 *   - selecting rows decides WHERE pd goes
 *   - selecting columns decides WHAT pd looks at / writes down
 *
 * Each level:
 *   title        short name shown in the level menu
 *   mission      "chart"  -> pd visits the places behind the data, then shows the chart
 *                "load"   -> student loads the file with pd.read_csv (grove isn't defined yet)
 *                "eat"    -> pd walks to each selected row and eats there (only the rows matter)
 *                "survey" -> pd visits each selected row and notes the selected columns
 *   goal         "select" -> student must select the same thing as `answer`
 *                "value"  -> student must compute the same value, from the same cells
 *                "series" -> one value per group (groupby / value_counts): same groups, values and cells
 *                "plot"   -> same chart kind and same data
 *   view         optional: "raw" draws the table as read_csv gives it without index_col
 *   setup        optional: code lines shown above the input (default: import + read_csv)
 *   done         optional: what pd says on success
 *   varName      the variable on the left of `=` in the code box
 *   answer       a reference solution; the targets are computed from it
 *   ordered      optional: on eating trips, the rows must also come in the same order
 *   peek         optional: alternative solutions shown by "Show me"
 *   report(v)    (value levels) what pd says at the end
 *   instructions HTML shown on the left
 *
 * To add a level, copy one of these and change the answer. The outlines on
 * the map and table are computed automatically.
 */
(function (root) {
  "use strict";

  const GROVE = {
    name: "grove",
    indexName: "patch",
    columns: ["kind", "shoots", "stalks", "height", "sunny"],
    rows: [
      ["creek",  "moso",   4, 3, 2.5, true],
      ["hill",   "golden", 7, 4, 1.8, true],
      ["pond",   "black",  2, 5, 3.1, false],
      ["cave",   "moso",   5, 2, 0.9, false],
      ["meadow", "golden", 3, 3, 2.2, true],
      ["ridge",  "black",  8, 4, 2.7, true],
      ["grotto", "golden", 6, 2, 1.4, false],
    ],
    // Map layout (SVG viewBox is 720 x 320). x,y is where the bamboo clump stands.
    // The trail visits places in row order, so .head() really is "nearest first".
    map: {
      home: [62, 272],
      places: {
        creek:  [148, 212],
        hill:   [245, 100],
        pond:   [340, 222],
        cave:   [440, 118],
        meadow: [530, 240],
        ridge:  [610, 125],
        grotto: [672, 250],
      },
    },
  };

  const fmt = (v) => (Number.isInteger(v) ? String(v) : (Math.round(v * 100) / 100).toString());

  const LEVELS = [
    {
      title: "Open the file",
      mission: "load",
      view: "raw", // show the table as read_csv returns it without index_col
      setup: ["import pandas as pd"],
      varName: "grove",
      answer: 'pd.read_csv("grove.csv")',
      goal: "select",
      done: "I know every place now! But I call them <b>0, 1, 2…</b> Wouldn't names be nicer?",
      instructions: `
        <p>Welcome to <b>Pandas Picnic</b>! Meet <b>pd</b> the panda: yes, the same <code>pd</code> as in
        <code>import pandas as pd</code>. pd is planning a bamboo picnic, and everything pd knows
        about the grove is written down in a file called <code>grove.csv</code>.</p>
        <p>A <b>CSV</b> file is just text: one line per row, with commas between the values.
        The first line holds the column names.</p>
        <p>Ask <b>pd</b> to read the file and turn it into a <b>DataFrame</b> (a table):</p>
        <pre>pd.read_csv("file_name.csv")</pre>
        <p class="tip">Watch pd read the file, and look at the row labels on the left of the table.</p>`,
    },
    {
      title: "Name the rows",
      mission: "load",
      setup: ["import pandas as pd"],
      varName: "grove",
      answer: 'pd.read_csv("grove.csv", index_col="patch")',
      peek: ['pd.read_csv("grove.csv", index_col=0)'],
      goal: "select",
      done: "Much better! I've made <code>grove</code> for you. From now on, ask <b>grove</b> for things!",
      instructions: `
        <p>Last time, pandas numbered the rows <code>0, 1, 2…</code> and kept <code>patch</code> as an ordinary column.</p>
        <p>But each patch already has a perfectly good name! Tell pandas to use the <b>patch</b> column as the row
        labels (the <b>index</b>) with <code>index_col</code>:</p>
        <pre>pd.read_csv("file_name.csv", index_col="column_name")</pre>
        <p class="tip">From now on, every level starts with <code>grove</code> loaded this way.</p>`,
    },
    {
      title: "Pick a column",
      mission: "survey",
      varName: "notes",
      answer: 'grove["shoots"]',
      goal: "select",
      instructions: `
        <p>pd's <code>read_csv</code> made the DataFrame <code>grove</code>. From now on, you <b>ask
        <code>grove</code></b> for things, and pd goes and does them on the map.</p>
        <p>Each <b>row</b> is a <b>place</b> on the map; each <b>column</b> is a <b>fact</b> about every place.
        (<b>shoots</b> are young sprouts; <b>stalks</b> are grown-up bamboo.)</p>
        <p>First, pd wants to count the <b>shoots</b> everywhere. Pick a whole column with its name in quotes,
        inside square brackets:</p>
        <pre>grove["column_name"]</pre>
        <p class="tip">Dashed outlines show what pd wants. Your selection glows green as you type.</p>`,
    },
    {
      title: "Several columns",
      mission: "survey",
      varName: "notes",
      answer: 'grove[["kind", "sunny"]]',
      goal: "select",
      instructions: `
        <p>pd wants to know what <b>kind</b> of bamboo each patch is, and whether it's <b>sunny</b>.</p>
        <p>To pick <i>several</i> columns, put a <b>list</b> of names inside the brackets. A list has its own
        square brackets, so you end up with two pairs:</p>
        <pre>grove[["first", "second"]]</pre>
        <p class="tip">One name gives a <b>Series</b> (one column).
        A list of names gives back a <b>DataFrame</b>.</p>`,
    },
    {
      title: "Just the first few",
      mission: "eat",
      varName: "lunch",
      answer: "grove.head(3)",
      goal: "select",
      instructions: `
        <p>Enough planning. pd's tummy is rumbling! Time to <b>eat</b> at the
        <b>first three patches</b> along the trail.</p>
        <p>On an eating trip, the <b>rows</b> you select are the places pd eats.
        <code>.head()</code> gives the first rows: 5 by default, or however many you ask for.</p>
        <pre>grove.head(n)</pre>
        <p class="tip"><code>.tail(n)</code> does the same from the bottom.</p>`,
    },
    {
      title: "A row by name",
      mission: "eat",
      varName: "lunch",
      answer: 'grove.loc["pond"]',
      goal: "select",
      instructions: `
        <p>Every row has a <b>label</b> (its <i>index</i>), shown on the left of the table:
        <code>creek</code>, <code>hill</code>, <code>pond</code>&hellip;</p>
        <p>pd has heard the <b>pond</b> patch is delicious. Use <code>.loc</code> with <b>square brackets</b>
        to pick a row by its label:</p>
        <pre>grove.loc["label"]</pre>
        <p class="tip">A single row comes back as a Series, with the column names as its index.</p>`,
    },
    {
      title: "Rows and a column",
      mission: "survey",
      varName: "notes",
      answer: 'grove.loc[["hill", "ridge"], "shoots"]',
      goal: "select",
      instructions: `
        <p><code>.loc</code> can take <b>two</b> things, separated by a comma: which <b>rows</b> (where to go),
        then which <b>columns</b> (what to look at).</p>
        <pre>grove.loc[rows, columns]</pre>
        <p>pd wants to check just the <b>shoots</b> at the <b>hill</b> and <b>ridge</b> patches.
        Use a list for the rows.</p>`,
    },
    {
      title: "Slicing by label",
      mission: "survey",
      varName: "notes",
      answer: 'grove.loc["pond":"meadow", "kind":"shoots"]',
      goal: "select",
      instructions: `
        <p>You can grab a whole <b>range</b> with a slice, <code>start:stop</code>.</p>
        <pre>grove.loc["first_row":"last_row", "first_col":"last_col"]</pre>
        <p>pd wants to survey the patches from <b>pond</b> to <b>meadow</b>, noting the columns from
        <b>kind</b> to <b>shoots</b>.</p>
        <p class="tip">With <code>.loc</code>, label slices <b>include</b> the stop label. That's different
        from ordinary Python slices.</p>`,
    },
    {
      title: "Slicing by position",
      mission: "eat",
      varName: "lunch",
      answer: "grove.iloc[2:5]",
      goal: "select",
      instructions: `
        <p><code>.iloc</code> is like <code>.loc</code>, but it uses <b>positions</b> (numbers) instead of labels.
        The first row is position <code>0</code>.</p>
        <p>pd liked last level's survey and wants to eat at the same patches (<b>pond</b>, <b>cave</b> and
        <b>meadow</b>), but pick them by position this time.</p>
        <pre>grove.iloc[start:stop]</pre>
        <p class="tip">Position slices work like normal Python: the <b>stop is not included</b>.
        So <code>2:5</code> means positions 2, 3, 4.</p>`,
    },
    {
      title: "Filter with a condition",
      mission: "eat",
      varName: "lunch",
      answer: 'grove[grove["shoots"] > 5]',
      goal: "select",
      instructions: `
        <p>Now for the fun part. pd only wants to eat where there are <b>more than 5 shoots</b>.</p>
        <p>First, try just the condition on its own:</p>
        <pre>grove["shoots"] > 5</pre>
        <p>This gives a column of <code>True</code>/<code>False</code>, one for every row (look at the output below the code).
        Put that inside <code>grove[ ... ]</code> and you keep only the <code>True</code> rows:</p>
        <pre>grove[condition]</pre>`,
    },
    {
      title: "Filter on text",
      mission: "eat",
      varName: "lunch",
      answer: 'grove[grove["kind"] == "golden"]',
      goal: "select",
      instructions: `
        <p>pd has a sweet tooth for <b>golden</b> bamboo.</p>
        <p>To test if values are equal, use <b>two</b> equals signs: <code>==</code>.
        (One <code>=</code> means "assign".) Text needs quotes.</p>
        <pre>grove[grove["kind"] == "something"]</pre>
        <p class="tip">There's also <code>!=</code> (not equal), <code>&lt;</code>, <code>&lt;=</code>,
        <code>&gt;</code> and <code>&gt;=</code>.</p>`,
    },
    {
      title: "Two conditions",
      mission: "eat",
      varName: "lunch",
      answer: 'grove[grove["sunny"] & (grove["shoots"] >= 4)]',
      peek: ['grove[(grove["sunny"] == True) & (grove["shoots"] >= 4)]'],
      goal: "select",
      instructions: `
        <p>pd wants to sunbathe while eating: <b>sunny</b> patches with <b>at least 4 shoots</b>.</p>
        <p>Combine conditions with <code>&amp;</code> (and), <code>|</code> (or), and flip one with <code>~</code> (not).
        Wrap each condition in <b>parentheses</b>:</p>
        <pre>grove[(condition1) &amp; (condition2)]</pre>
        <p class="tip">Python's own <code>and</code>/<code>or</code> don't work on whole columns. Try it and read the error!</p>
        <p class="tip">The <code>sunny</code> column already holds <code>True</code>/<code>False</code>, so it can be a condition all by itself.</p>`,
    },
    {
      title: "Add it up",
      mission: "eat",
      varName: "total",
      answer: 'grove["shoots"].sum()',
      goal: "value",
      report: (v) => `I ate <b>${fmt(v)}</b> shoots! What a feast.`,
      instructions: `
        <p>Feast time! pd will eat at <b>every</b> patch and count the shoots along the way.
        How many shoots is that in <b>total</b>?</p>
        <p>Select the column, then call a <b>summary method</b> on it to boil it down to one number:</p>
        <pre>grove["column"].sum()</pre>
        <p class="tip">Other summaries: <code>.mean()</code>, <code>.median()</code>, <code>.max()</code>,
        <code>.min()</code>, <code>.count()</code>.</p>`,
    },
    {
      title: "Average of a group",
      mission: "survey",
      varName: "avg",
      answer: 'grove[grove["kind"] == "golden"]["shoots"].mean()',
      peek: ['grove.loc[grove["kind"] == "golden", "shoots"].mean()'],
      goal: "value",
      report: (v) => `Golden patches have <b>${fmt(v)}</b> shoots on average!`,
      instructions: `
        <p>pd is a scientist at heart. What's the <b>average number of shoots</b> in the
        <b>golden</b> patches?</p>
        <p>You can chain steps: <b>filter</b> the rows, <b>pick</b> a column, then <b>summarise</b>:</p>
        <pre>grove[condition]["column"].mean()</pre>
        <p class="tip">Or do the first two steps at once:
        <code>grove.loc[condition, "column"]</code></p>`,
    },
    {
      title: "Biggest first",
      mission: "eat",
      ordered: true, // pd must visit the places in this order
      varName: "lunch",
      answer: 'grove.sort_values("shoots", ascending=False).head(3)',
      peek: ['grove.nlargest(3, "shoots")'],
      goal: "select",
      instructions: `
        <p>pd wants to eat at the <b>three patches with the most shoots</b>, best one first.</p>
        <p><code>.sort_values("column")</code> sorts the rows, smallest first. Pass
        <code>ascending=False</code> to put the biggest first, then take the top few:</p>
        <pre>grove.sort_values("column", ascending=False).head(n)</pre>
        <p class="tip">pd visits places in the order of your result. Watch the route change when you sort!</p>`,
    },
    {
      title: "Shady snack",
      mission: "survey",
      varName: "tallest",
      answer: 'grove.loc[~grove["sunny"], "height"].max()',
      peek: ['grove[grove["sunny"] == False]["height"].max()'],
      goal: "value",
      report: (v) => `The tallest shady bamboo is <b>${fmt(v)} m</b>. Perfect for a nap underneath!`,
      instructions: `
        <p>It's a hot day. What's the <b>tallest height</b> among the patches that are
        <b>not sunny</b>?</p>
        <p>Put it all together. Use <code>~</code> to flip a True/False condition, <code>.loc</code> to
        pick rows and a column, and a summary method to finish.</p>
        <pre>grove.loc[~condition, "column"].max()</pre>`,
    },
    {
      title: "Count the kinds",
      mission: "survey",
      varName: "counts",
      answer: 'grove["kind"].value_counts()',
      goal: "series",
      done: "Golden bamboo is the most common. Lucky me!",
      instructions: `
        <p>How many patches of each <b>kind</b> of bamboo are there?</p>
        <p><code>.value_counts()</code> counts how many times each value appears in a column. You get back a
        Series with <b>one row per value</b>, biggest count first:</p>
        <pre>grove["column"].value_counts()</pre>
        <p class="tip">pd makes a tally mark in the notebook for every patch, one line per kind.</p>`,
    },
    {
      title: "Group and total",
      mission: "eat",
      varName: "per_kind",
      answer: 'grove.groupby("kind")["shoots"].sum()',
      goal: "series",
      done: "One kind at a time is the best way to eat. Golden wins!",
      instructions: `
        <p>pd wants to eat <b>one kind at a time</b> and keep a separate count of shoots for each kind.</p>
        <p><code>.groupby()</code> does exactly that, in three steps:</p>
        <ol class="steps"><li><b>Split</b> the rows into groups by a column</li><li><b>Pick</b> the column to summarise</li><li><b>Combine</b> each group into one number</li></ol>
        <pre>grove.groupby("group_column")["column"].sum()</pre>
        <p class="tip">Watch pd's route: all the patches of one kind, then the next kind.</p>`,
    },
    {
      title: "Sunny vs shady",
      mission: "survey",
      varName: "avg_height",
      answer: 'grove.groupby("sunny")["height"].mean()',
      goal: "series",
      done: "Sunny bamboo grows taller on average. Science!",
      instructions: `
        <p>Does sunshine help bamboo grow? Find the <b>average height</b> of the sunny patches and of the shady ones.</p>
        <p>You can group by any column, even a True/False one, and use any summary method:</p>
        <pre>grove.groupby("group_column")["column"].mean()</pre>`,
    },
    {
      title: "Draw a chart",
      mission: "chart",
      varName: "chart",
      answer: 'grove["shoots"].plot(kind="bar")',
      peek: ['grove["shoots"].plot.bar()', 'grove.plot(kind="bar", y="shoots")'],
      goal: "plot",
      done: "Now I can see at a glance where the most shoots are!",
      instructions: `
        <p>Numbers are great, but a <b>chart</b> is easier to read at a glance.</p>
        <p>Any Series has a <code>.plot()</code> method. Choose the chart type with <code>kind</code>:</p>
        <pre>grove["column"].plot(kind="bar")</pre>
        <p>Make a <b>bar chart</b> of the shoots in every patch.</p>
        <p class="tip">Try <code>kind="line"</code>, <code>"barh"</code> and <code>"pie"</code> too. The chart appears under your code as you type.</p>`,
    },
    {
      title: "Picnic report",
      mission: "chart",
      varName: "report",
      answer: 'grove.groupby("kind")["shoots"].sum().plot(kind="bar")',
      peek: ['grove.groupby("kind")["shoots"].sum().plot.bar()'],
      goal: "plot",
      done: "What a picnic! Thank you for all your help. 🐼🎋",
      instructions: `
        <p>Final level! pd wants a chart for the picnic report: the <b>total shoots for each kind</b> of bamboo,
        as a <b>bar chart</b>.</p>
        <p>Put it all together: <b>group</b>, <b>pick</b> a column, <b>summarise</b>, then <b>plot</b>.</p>
        <pre>grove.groupby(...)[...].sum().plot(kind="bar")</pre>`,
    },
  ];

  root.PANDAS_PICNIC = { datasets: { grove: GROVE }, LEVELS };
  if (typeof module !== "undefined" && module.exports) module.exports = root.PANDAS_PICNIC;
})(typeof window !== "undefined" ? window : globalThis);
