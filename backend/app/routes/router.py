from fastapi import APIRouter
from app.routes import users
from app.routes.accessrequests import crud as accessrequests_crud
from app.routes.contact import crud as contact_crud
from app.routes import library_chat_workspace, studio_help
from app.routes.scriptgenerationtemplate import crud as scripttemplates_crud
from app.routes.scriptgenerationtemplate import viralscripttopicresearch as scripttemplates_generate
from app.routes.payments import crud as payments_crud
from app.routes.payments import webhook as payments_webhook
from app.routes.profile import usagehistory as profile_usagehistory
from app.routes import library_imports
from app.routes.project import folder_assets, folders, projectcrud, video_references
from app.routes.project import paidscripttoscenesplitter
from app.routes.project import freescripttoscenesplitter
from app.routes.project import generatedscenecard
from app.routes.project import imagegeneration
from app.routes.project import imageregeneration
from app.routes.project import animationgeneration

api_router = APIRouter()

api_router.include_router(users.router)
# Public by design: users who need to request access cannot pass the normal
# authenticated dependency while allowed_only mode excludes their email.
api_router.include_router(accessrequests_crud.router)
# Unauthenticated by design — see its module docstring for why the one action
# a blocked/signed-out user must still be able to take isn't behind auth.
api_router.include_router(contact_crud.router)
# Customer visual asset CRUD is available only within project folders.
api_router.include_router(library_chat_workspace.router)
api_router.include_router(studio_help.router)
api_router.include_router(folder_assets.router)
api_router.include_router(library_imports.router)
api_router.include_router(scripttemplates_generate.router)
api_router.include_router(scripttemplates_crud.router)
api_router.include_router(payments_crud.router)
api_router.include_router(payments_webhook.router)

# /profile's two tabs are split by the table they read rather than by the page
# they feed: usage history (project_expence_tracker + users.miscellaneous_credit_spent)
# lives here, payment history (credit_topups) in payments_crud above.
api_router.include_router(profile_usagehistory.router)

# projectcrud first — paidscripttoscenesplitter/freescripttoscenesplitter/
# generatedscenecard/imagegeneration/animationgeneration all import its
# _get_owned_project helper (credit reservation lives in app/credits.py).
# generatedscenecard's literal /projects/scenes/cancel_generation must not be
# shadowed, and paidscripttoscenesplitter/freescripttoscenesplitter are
# registered before it even though neither actually has a colliding literal
# path today, matching the same shadowing-avoidance discipline documented on
# the scripttemplates routers above.
api_router.include_router(folders.router)
api_router.include_router(video_references.router)
api_router.include_router(projectcrud.router)
api_router.include_router(paidscripttoscenesplitter.router)
api_router.include_router(freescripttoscenesplitter.router)
api_router.include_router(generatedscenecard.router)
api_router.include_router(imagegeneration.router)
# imageregeneration imports helpers straight from imagegeneration (reuses its
# _generate_image_bytes/_model_quality_and_cost/_image_size_for), so it's registered
# right after it; its two paths (/sync_animation_prompt, /regenerate_and_save)
# are literal and distinct from imagegeneration's own, so order doesn't matter
# for routing, only for readability of the import relationship.
api_router.include_router(imageregeneration.router)
api_router.include_router(animationgeneration.router)
# app.routes.project.voiceovertts (voiceover generation) is still a placeholder,
# not registered yet — deferred per CLAUDE.md's project-folder scope notes.
