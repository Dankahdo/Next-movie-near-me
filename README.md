# Next movie near me

Lists movies starting in the next 30 minutes at AMCs near you.

Double-click `start.cmd`, or run `npm start` and open http://localhost:4830.
Enter your town once, like "Burbank, CA". It's remembered after that.

Showtimes are read from CinemaClock's public pages, for personal use only. Each theatre page is kept for
15 minutes to go easy on the site. If the site changes its layout, fix the parsing in `showtimes.js`.

`npm test` runs the tests.
