define config.quit_action = Quit(confirm=True)

screen confirm(message, yes_action, no_action):
    modal True

    vbox:
        align (0.5, 0.5)

        text _(message)
        textbutton _("Yes") action yes_action
        textbutton _("No") action no_action
