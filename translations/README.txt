Your plugin's translations reside here. They are managed with pybabel (Babel)
directly; run the commands from the repository root.

Extract translatable strings into the template (messages.pot):
    pybabel extract --sort-output -F babel.cfg -o translations/messages.pot .

Create a new locale catalog (e.g. de):
    pybabel init -i translations/messages.pot -d translations -l de

Update an existing catalog after the template changed:
    pybabel update -i translations/messages.pot -d translations -l de

Compile catalogs into the .mo files OctoPrint loads at runtime:
    pybabel compile -d translations -l de

To bundle a translation with the plugin, the compiled catalog must also live
under octoprint_logmonitor/translations/<locale>/LC_MESSAGES/:
    mkdir -p octoprint_logmonitor/translations/de/LC_MESSAGES
    cp translations/de/LC_MESSAGES/messages.mo \
       octoprint_logmonitor/translations/de/LC_MESSAGES/
